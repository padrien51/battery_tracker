# Battery Tracker pour Home Assistant

[![HACS Custom](https://img.shields.io/badge/HACS-Custom-41BDF5.svg)](https://hacs.xyz/)
![Version](https://img.shields.io/badge/version-1.4.0-blue.svg)
![Home Assistant](https://img.shields.io/badge/Home%20Assistant-2025.10%2B-03A9F4.svg)

Suivez l'historique des changements de piles de tous vos capteurs sur batterie, avec une carte Lovelace dédiée, regroupée par pièce, installée en même temps que l'intégration.

## Fonctionnalités

- **Détection automatique, sans redémarrage :** tous les capteurs avec une `device_class` `battery` sont suivis. Un nouveau capteur ajouté plus tard est détecté dès qu'il apparaît dans Home Assistant.
- **Deux capteurs compagnons par pile :**
  - `sensor.<capteur>_last_battery_change` : date du dernier changement de pile (« Non changée » tant qu'aucune date n'a été saisie).
  - `sensor.<capteur>_last_known_battery_level` : dernier niveau connu, affiché par la carte quand le capteur est indisponible.
- **Suggestions de changement de pile :** quand le niveau passe de 30 % ou moins à 95 % ou plus, la carte propose « Changement de pile probable le … ? » avec **Confirmer** / **Ignorer**. Rien n'est enregistré sans votre confirmation, pour éviter les faux positifs. Les appareils rechargeables (application mobile) ne déclenchent pas de suggestion.
- **Nettoyage automatique :** quand un capteur de batterie est supprimé, ses deux capteurs compagnons le sont aussi. Les compagnons orphelins sont nettoyés à chaque analyse (démarrage de Home Assistant ou rechargement de l'intégration).
- **Carte Lovelace intégrée :**
  - regroupement par pièce, icônes de batterie colorées selon le niveau ;
  - bouton **Changée** qui ouvre un calendrier pour saisir la date du changement (la date reste toujours celle que vous choisissez) ;
  - chargée automatiquement par l'intégration : aucune ressource à ajouter.

## Installation

### Via HACS (recommandé)

1. Dans HACS, ouvrez le menu (3 points) > **Dépôts personnalisés**.
2. Ajoutez `https://github.com/padrien51/battery_tracker` avec le type **Intégration**.
3. Recherchez « **Battery Tracker** », téléchargez-le, puis redémarrez Home Assistant.

L'intégration et la carte s'installent en une seule fois.

### Manuelle

1. Copiez le dossier `custom_components/battery_tracker/` dans le dossier `custom_components/` de votre configuration Home Assistant.
2. Redémarrez Home Assistant.

La carte est fournie avec l'intégration : rien d'autre à copier.

## Configuration

1. Allez dans **Paramètres > Appareils et services**.
2. Cliquez sur **Ajouter une intégration** et recherchez « **Battery Tracker** ».
3. Validez. Aucune option n'est nécessaire.

## Mise à jour depuis une version antérieure à 1.3.0

- La carte est désormais servie par l'intégration (`/battery_tracker/battery-tracker-card.js`). Si vous aviez ajouté l'ancienne ressource `/local/battery-tracker-card/battery-tracker-card.js`, supprimez-la dans **Paramètres > Tableaux de bord > Ressources** (et le dossier correspondant dans `www/`) pour éviter un chargement en double.
- L'ancien service temporaire de nettoyage n'existe plus : le nettoyage des capteurs orphelins se fait tout seul.
- Vos dates de changement déjà enregistrées sont conservées.

## Utilisation

### La carte Lovelace

Ajoutez une carte « Manuelle » à votre tableau de bord :

```yaml
type: custom:battery-tracker-card
title: Suivi des Piles
```

La carte liste vos capteurs par pièce. Le bouton **Changée** ouvre une boîte de dialogue pour confirmer ou modifier la date du changement. Quand une suggestion apparaît sous un capteur, **Confirmer** enregistre la date proposée et **Ignorer** la fait disparaître sans rien modifier.

#### Choisir la disposition

L'option `layout` choisit l'affichage. Elle est aussi disponible dans l'éditeur visuel de la carte (champ « Disposition »).

| `layout` | Rendu |
|---|---|
| `list` (défaut) | Liste épurée : une ligne par pile avec barre de niveau, groupée par pièce |
| `tiles` | Tuiles avec jauge circulaire, triées de la plus faible à la plus chargée |
| `dashboard` | Tableau de bord : résumé, piles à remplacer en tête, pièces repliables |
| `visual` | Grosses icônes de pile, groupées par pièce |
| `classic` | L'ancien affichage |

```yaml
type: custom:battery-tracker-card
title: Suivi des Piles
layout: dashboard
```

### Les services

**`battery_tracker.set_battery_changed_date`** : enregistre une date de changement (maintenant si `changed_at` est omis). Une date sans fuseau est interprétée dans le fuseau horaire de Home Assistant.

```yaml
service: battery_tracker.set_battery_changed_date
target:
  entity_id: sensor.votre_capteur_de_batterie
data:
  changed_at: '2025-01-15 18:00:00'
```

**`battery_tracker.dismiss_probable_change`** : ignore la suggestion de changement en cours pour un capteur, sans enregistrer de date.

```yaml
service: battery_tracker.dismiss_probable_change
target:
  entity_id: sensor.votre_capteur_de_batterie
```

Dans les deux cas, `entity_id` est le capteur de batterie d'origine, pas le capteur compagnon.

## Débogage

Pour activer les journaux de débogage, ajoutez ceci à `configuration.yaml` :

```yaml
logger:
  default: info
  logs:
    custom_components.battery_tracker: debug
```
