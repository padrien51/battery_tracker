"""Sensor platform for Battery Tracker."""
from __future__ import annotations

import logging
from datetime import datetime, timezone

from homeassistant.const import EVENT_STATE_CHANGED
from homeassistant.core import HomeAssistant, callback, Event
from homeassistant.config_entries import ConfigEntry
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.entity import DeviceInfo
from homeassistant.components.sensor import SensorEntity, SensorDeviceClass
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers.restore_state import RestoreEntity
from homeassistant.helpers.start import async_at_started
from homeassistant.util import dt as dt_util

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)


COMPANION_SUFFIXES = ("_last_battery_change", "_last_known_battery_level")
COMPANION_UID_SUFFIXES = ("-last-battery-change", "-last-known-battery-level")

# A probable battery change is suggested (never applied) when the level goes
# from LOW_LEVEL_THRESHOLD or less to FULL_LEVEL_THRESHOLD or more.
LOW_LEVEL_THRESHOLD = 30
FULL_LEVEL_THRESHOLD = 95
# Rechargeable devices (phones, tablets): a recharge is not a battery change.
NO_SUGGESTION_PLATFORMS = {"mobile_app"}
ATTR_PROBABLE_CHANGE_AT = "probable_change_at"
ATTR_PROBABLE_CHANGE_FROM = "probable_change_from"


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up the sensor platform."""
    _LOGGER.info("Setting up Battery Tracker sensor platform.")
    tracker = BatteryTracker(hass, entry, async_add_entities)
    tracker.initialize()


def _is_companion(entity_id: str) -> bool:
    """Return True if the entity is one of our own companion sensors."""
    return entity_id.endswith(COMPANION_SUFFIXES)


class BatteryTracker:
    """Tracks battery sensors and creates companion 'last changed' sensors."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        async_add_entities: AddEntitiesCallback,
    ):
        self.hass = hass
        self.entry = entry
        self.async_add_entities = async_add_entities
        # parent entity_id -> parent unique_id
        self.tracked_entities: dict[str, str] = {}

    def initialize(self):
        """Discover battery sensors now and keep discovering them later."""
        _LOGGER.debug("Initializing Battery Tracker.")

        @callback
        def async_state_changed(event: Event) -> None:
            """A sensor state appeared or changed: track it if it is a new battery sensor."""
            entity_id = event.data.get("entity_id", "")
            if entity_id in self.tracked_entities or not entity_id.startswith("sensor."):
                return
            self.async_process_entity(entity_id)

        @callback
        def async_registry_updated(event: Event) -> None:
            """Follow removals and renames of tracked battery sensors."""
            action = event.data["action"]
            entity_id = event.data.get("entity_id")
            if action == "remove" and entity_id in self.tracked_entities:
                self.async_remove_companions(self.tracked_entities.pop(entity_id))
            elif action == "update" and "old_entity_id" in event.data:
                # Parent renamed: keep its companions (same unique_id), just re-key.
                old_id = event.data["old_entity_id"]
                if old_id in self.tracked_entities:
                    self.tracked_entities[entity_id] = self.tracked_entities.pop(old_id)

        @callback
        def async_scan(_hass: HomeAssistant) -> None:
            """Initial scan, once Home Assistant has started (or right away)."""
            for state in self.hass.states.async_all("sensor"):
                self.async_process_entity(state.entity_id)
            self.async_remove_orphans()

        self.entry.async_on_unload(
            self.hass.bus.async_listen(EVENT_STATE_CHANGED, async_state_changed)
        )
        self.entry.async_on_unload(
            self.hass.bus.async_listen(er.EVENT_ENTITY_REGISTRY_UPDATED, async_registry_updated)
        )
        # Runs immediately if HA is already running (integration just added or
        # reloaded), otherwise when HA finishes starting.
        self.entry.async_on_unload(async_at_started(self.hass, async_scan))

    @callback
    def async_process_entity(self, entity_id: str) -> None:
        """Start tracking entity_id if it is a battery sensor."""
        if not isinstance(entity_id, str) or not entity_id.startswith("sensor."):
            return

        # Ignorer nos propres capteurs compagnons pour éviter une boucle infinie
        if _is_companion(entity_id) or entity_id in self.tracked_entities:
            return

        state = self.hass.states.get(entity_id)
        if not state or state.attributes.get("device_class") != SensorDeviceClass.BATTERY:
            return

        entity_entry = er.async_get(self.hass).async_get(entity_id)
        if not entity_entry or not entity_entry.unique_id:
            _LOGGER.debug("Cannot track %s because it has no unique_id.", entity_id)
            return
        if entity_entry.platform == DOMAIN:
            return

        self.tracked_entities[entity_id] = entity_entry.unique_id
        self.async_add_entities([
            BatteryLastChangedSensor(self.hass, entity_entry),
            BatteryLastKnownLevelSensor(self.hass, entity_entry),
        ])

    @callback
    def async_remove_companions(self, parent_unique_id: str) -> None:
        """Remove both companion sensors of a parent from the registry."""
        ent_reg = er.async_get(self.hass)
        for entry in er.async_entries_for_config_entry(ent_reg, self.entry.entry_id):
            if entry.unique_id in (
                f"{parent_unique_id}{suffix}" for suffix in COMPANION_UID_SUFFIXES
            ):
                _LOGGER.info("Removing companion %s (battery sensor gone).", entry.entity_id)
                ent_reg.async_remove(entry.entity_id)

    @callback
    def async_remove_orphans(self) -> None:
        """Remove companions whose parent battery sensor no longer exists."""
        ent_reg = er.async_get(self.hass)
        parent_uids = {
            entry.unique_id
            for entry in ent_reg.entities.values()
            if entry.domain == "sensor" and entry.platform != DOMAIN
        }
        for entry in er.async_entries_for_config_entry(ent_reg, self.entry.entry_id):
            parent_uid = next(
                (
                    entry.unique_id[: -len(suffix)]
                    for suffix in COMPANION_UID_SUFFIXES
                    if entry.unique_id.endswith(suffix)
                ),
                None,
            )
            # Also catches the old "..._last_known_battery_level_last_..."
            # duplicates, whose parent was itself a companion.
            if parent_uid is None or parent_uid not in parent_uids:
                _LOGGER.info("Removing orphaned companion %s.", entry.entity_id)
                ent_reg.async_remove(entry.entity_id)


class BatteryLastChangedSensor(SensorEntity, RestoreEntity):
    """Representation of a last battery change sensor."""

    _attr_has_entity_name = True

    def __init__(self, hass: HomeAssistant, parent_entity: er.RegistryEntry) -> None:
        """Initialize the sensor."""
        self.hass = hass
        self._parent_entity = parent_entity
        self._attr_unique_id = f"{parent_entity.unique_id}-last-battery-change"
        sanitized_parent_id = parent_entity.entity_id.split(".")[-1]
        self.entity_id = f"sensor.{sanitized_parent_id}_last_battery_change"
        self._attr_native_value = None
        self._attr_device_class = None

        device_reg = dr.async_get(hass)
        parent_device = device_reg.async_get(parent_entity.device_id) if parent_entity.device_id else None

        if parent_device:
            self._attr_device_info = DeviceInfo(
                identifiers=parent_device.identifiers,
            )
        else:
            self._attr_device_info = DeviceInfo(
                identifiers={(DOMAIN, parent_entity.unique_id)},
                name=parent_entity.name or sanitized_parent_id,
            )

    async def async_added_to_hass(self) -> None:
        """Listen for our custom update event and restore state."""
        await super().async_added_to_hass()

        # Restore the last known state
        last_state = await self.async_get_last_state()
        if last_state and last_state.state not in ("unknown", "unavailable", "Non changée"):
            try:
                self.async_update_state(datetime.fromisoformat(last_state.state))
            except (ValueError, TypeError):
                _LOGGER.warning(f"Could not parse last state for {self.entity_id}: {last_state.state}")


        @callback
        def handle_update_event(event: Event):
            """Handle the service call event."""
            if event.data.get("unique_id") == self.unique_id:
                new_datetime = datetime.fromisoformat(event.data.get("datetime"))
                self.async_update_state(new_datetime)

        self.async_on_remove(
            self.hass.bus.async_listen(f"{DOMAIN}_update_event", handle_update_event)
        )

    @property
    def name(self) -> str:
        return "Last battery change"

    @property
    def native_value(self):
        """Return the state of the sensor."""
        if self._attr_native_value is None:
            return "Non changée"
        return self._attr_native_value

    @callback
    def async_update_state(self, new_datetime: datetime):
        """Update the state of the sensor."""
        self._attr_device_class = SensorDeviceClass.TIMESTAMP
        self._attr_native_value = new_datetime
        self.async_write_ha_state()


class BatteryLastKnownLevelSensor(SensorEntity, RestoreEntity):
    """Representation of a sensor tracking the last known battery level."""

    _attr_has_entity_name = True
    _attr_device_class = SensorDeviceClass.BATTERY
    _attr_native_unit_of_measurement = "%"

    def __init__(self, hass: HomeAssistant, parent_entity: er.RegistryEntry) -> None:
        """Initialize the sensor."""
        self.hass = hass
        self._parent_entity = parent_entity
        self._attr_unique_id = f"{parent_entity.unique_id}-last-known-battery-level"
        sanitized_parent_id = parent_entity.entity_id.split(".")[-1]
        self.entity_id = f"sensor.{sanitized_parent_id}_last_known_battery_level"
        self._attr_native_value = None
        self._probable_change_at: datetime | None = None
        self._probable_change_from: float | None = None

        device_reg = dr.async_get(hass)
        parent_device = device_reg.async_get(parent_entity.device_id) if parent_entity.device_id else None

        if parent_device:
            self._attr_device_info = DeviceInfo(
                identifiers=parent_device.identifiers,
            )
        else:
            self._attr_device_info = DeviceInfo(
                identifiers={(DOMAIN, parent_entity.unique_id)},
                name=parent_entity.name or sanitized_parent_id,
            )

    async def async_added_to_hass(self) -> None:
        """Listen for state changes of the parent sensor."""
        await super().async_added_to_hass()
        from homeassistant.helpers.event import async_track_state_change_event

        # Restore the last known state
        last_state = await self.async_get_last_state()
        if last_state and last_state.state not in ("unknown", "unavailable"):
            try:
                self._attr_native_value = float(last_state.state)
            except ValueError:
                pass
        if last_state:
            restored_at = last_state.attributes.get(ATTR_PROBABLE_CHANGE_AT)
            if restored_at:
                self._probable_change_at = dt_util.parse_datetime(str(restored_at))
                self._probable_change_from = last_state.attributes.get(ATTR_PROBABLE_CHANGE_FROM)

        # Check current state of parent entity (the battery may have been
        # swapped while Home Assistant was off).
        parent_state = self.hass.states.get(self._parent_entity.entity_id)
        if parent_state and parent_state.state not in ("unknown", "unavailable"):
            try:
                self._async_set_level(float(parent_state.state), dt_util.utcnow())
            except ValueError:
                pass

        @callback
        def async_parent_state_changed(event: Event) -> None:
            """Handle parent state changes."""
            new_state = event.data.get("new_state")
            if new_state and new_state.state not in ("unknown", "unavailable"):
                try:
                    self._async_set_level(float(new_state.state), new_state.last_changed)
                    self.async_write_ha_state()
                except ValueError:
                    pass

        change_sensor_uid = f"{self._parent_entity.unique_id}-last-battery-change"

        @callback
        def async_change_date_set(event: Event) -> None:
            """A change date was set for this battery: the suggestion is handled."""
            if event.data.get("unique_id") == change_sensor_uid:
                self._async_clear_suggestion()

        @callback
        def async_dismissed(event: Event) -> None:
            """The user ignored the suggestion."""
            if event.data.get("unique_id") == self.unique_id:
                self._async_clear_suggestion()

        self.async_on_remove(
            async_track_state_change_event(
                self.hass, [self._parent_entity.entity_id], async_parent_state_changed
            )
        )
        self.async_on_remove(
            self.hass.bus.async_listen(f"{DOMAIN}_update_event", async_change_date_set)
        )
        self.async_on_remove(
            self.hass.bus.async_listen(f"{DOMAIN}_dismiss_event", async_dismissed)
        )

    @callback
    def _async_set_level(self, level: float, when: datetime) -> None:
        """Store a new level, and suggest a battery change on a low -> full jump."""
        previous = self._attr_native_value
        if (
            previous is not None
            and previous <= LOW_LEVEL_THRESHOLD
            and level >= FULL_LEVEL_THRESHOLD
            and self._parent_entity.platform not in NO_SUGGESTION_PLATFORMS
        ):
            _LOGGER.info(
                "Probable battery change on %s (%s%% -> %s%%), waiting for confirmation.",
                self._parent_entity.entity_id, previous, level,
            )
            self._probable_change_at = when
            self._probable_change_from = previous
        self._attr_native_value = level

    @callback
    def _async_clear_suggestion(self) -> None:
        if self._probable_change_at is None:
            return
        self._probable_change_at = None
        self._probable_change_from = None
        self.async_write_ha_state()

    @property
    def extra_state_attributes(self):
        """Expose a pending probable battery change, if any."""
        if self._probable_change_at is None:
            return None
        return {
            ATTR_PROBABLE_CHANGE_AT: self._probable_change_at.isoformat(),
            ATTR_PROBABLE_CHANGE_FROM: self._probable_change_from,
        }

    @property
    def name(self) -> str:
        return "Last known battery level"