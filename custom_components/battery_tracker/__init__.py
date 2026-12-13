"""The Battery Tracker integration."""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path

from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.config_entries import ConfigEntry
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig

from .const import CARD_FILENAME, CARD_URL, DOMAIN

_LOGGER = logging.getLogger(__name__)


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    """Set up the Battery Tracker component."""
    hass.data.setdefault(DOMAIN, {})
    await _async_register_card(hass)
    return True


async def _async_register_card(hass: HomeAssistant) -> None:
    """Serve the bundled Lovelace card and load it in the frontend."""
    if hass.http is None:
        return
    base = Path(__file__).parent
    card_path = base / "www" / CARD_FILENAME
    manifest = await hass.async_add_executor_job(
        (base / "manifest.json").read_text, "utf-8"
    )
    version = json.loads(manifest).get("version", "0")
    await hass.http.async_register_static_paths(
        [StaticPathConfig(CARD_URL, str(card_path), True)]
    )
    add_extra_js_url(hass, f"{CARD_URL}?v={version}")


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up Battery Tracker from a config entry."""
    ent_reg = er.async_get(hass)

    async def handle_set_battery_changed_date(call: ServiceCall):
        """Handle the service call to fire an event to update a battery changed date."""
        entity_ids = call.data.get("entity_id")
        changed_at_str = call.data.get("changed_at")

        if not entity_ids:
            return
        
        if isinstance(entity_ids, str):
            entity_ids = [entity_ids]

        target_datetime = dt_util.utcnow()
        if changed_at_str:
            parsed = (
                changed_at_str
                if isinstance(changed_at_str, datetime)
                else dt_util.parse_datetime(str(changed_at_str))
            )
            if parsed is None:
                _LOGGER.error("Invalid date format for 'changed_at': %s", changed_at_str)
                return
            if parsed.tzinfo is None:
                # No offset given (e.g. from the service UI): it is a local time
                # in Home Assistant's time zone, not the server's.
                parsed = parsed.replace(tzinfo=dt_util.get_default_time_zone())
            target_datetime = dt_util.as_utc(parsed)

        for entity_id in entity_ids:
            source_entity = ent_reg.async_get(entity_id)
            if not source_entity:
                _LOGGER.warning(f"Entity {entity_id} not found in registry")
                continue

            companion_unique_id = f"{source_entity.unique_id}-last-battery-change"
            
            _LOGGER.debug(f"Firing event to update {companion_unique_id}")
            hass.bus.async_fire(
                f"{DOMAIN}_update_event",
                {
                    "unique_id": companion_unique_id,
                    "datetime": target_datetime.isoformat(),
                },
            )

    hass.services.async_register(DOMAIN, "set_battery_changed_date", handle_set_battery_changed_date)

    async def handle_dismiss_probable_change(call: ServiceCall):
        """Forget a probable battery change suggested for a battery sensor."""
        entity_ids = call.data.get("entity_id")
        if not entity_ids:
            return
        if isinstance(entity_ids, str):
            entity_ids = [entity_ids]

        for entity_id in entity_ids:
            source_entity = ent_reg.async_get(entity_id)
            if not source_entity:
                _LOGGER.warning("Entity %s not found in registry", entity_id)
                continue
            hass.bus.async_fire(
                f"{DOMAIN}_dismiss_event",
                {"unique_id": f"{source_entity.unique_id}-last-known-battery-level"},
            )

    hass.services.async_register(DOMAIN, "dismiss_probable_change", handle_dismiss_probable_change)

    entry.async_on_unload(
        lambda: hass.services.async_remove(DOMAIN, "set_battery_changed_date")
    )
    entry.async_on_unload(
        lambda: hass.services.async_remove(DOMAIN, "dismiss_probable_change")
    )

    await hass.config_entries.async_forward_entry_setups(entry, ["sensor"])

    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload a config entry."""
    return await hass.config_entries.async_unload_platforms(entry, ["sensor"])
