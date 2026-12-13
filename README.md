# Intégration Battery Tracker pour Home Assistant

Cette intégration pour Home Assistant vous aide à suivre l'historique des changements de piles pour tous vos capteurs alimentés par batterie, avec une carte Lovelace dédiée pour une gestion facile.

## Fonctionnalités

- **Détection Automatique :** Détecte automatiquement tous les capteurs avec une `device_class` de `battery`.
- **Capteurs Compagnons :** Crée pour chaque capteur de batterie une entité `sensor.*_last_battery_change` qui stocke la date du dernier changement.
- **Carte Lovelace Avancée :**
    - **Regroupement par Pièce :** Organise automatiquement vos capteurs par pièce pour une meilleure lisibilité.
    - **Icônes Dynamiques :** Affiche une icône de batterie dont la couleur et le remplissage s'adaptent au niveau de charge.
    - **Gestion Simplifiée des Dates :**
    - Par défaut, un nouveau capteur affiche "Non changée", indiquant qu'aucune date de changement n'a encore été enregistrée.
    - Un clic sur le bouton "Changée" ouvre un calendrier pour sélectionner la date du changement. La date est enregistrée avec l'heure actuelle pour un suivi précis du "il y a...".
- **Service de Mise à Jour :** Fournit un service pour mettre à jour la date de changement, utilisable dans des contextes plus avancés comme les automatisations.


## Installation

### Via HACS (recommandé)

1.  Dans HACS, ouvrez le menu (3 points) > **Dépôts personnalisés**.
2.  Ajoutez `https://github.com/padrien51/battery_tracker` avec le type **Intégration**.
3.  Recherchez "**Battery Tracker**" dans HACS, téléchargez-le, puis redémarrez Home Assistant.

### Manuelle

1.  Copiez le dossier `custom_components/battery_tracker/` de ce projet dans le dossier `custom_components/` de votre configuration Home Assistant.
2.  Redémarrez Home Assistant.

La carte Lovelace est fournie avec l'intégration : rien d'autre à copier.

## Configuration

1.  Allez dans **Paramètres > Appareils et services**.
2.  Cliquez sur **Ajouter une intégration** et recherchez "**Battery Tracker**".
3.  Validez. Aucune option n'est nécessaire.

La carte est chargée automatiquement par l'intégration (servie depuis `/battery_tracker/battery-tracker-card.js`). Il n'est **pas** nécessaire d'ajouter une ressource Lovelace. Si vous aviez ajouté l'ancienne ressource `/local/battery-tracker-card/battery-tracker-card.js`, supprimez-la (**Paramètres > Tableaux de bord > Ressources**) pour éviter un chargement en double.

## Utilisation

### La carte Lovelace
C'est la méthode d'utilisation principale. Ajoutez une carte "Manuelle" à votre tableau de bord avec ce code :

```yaml
type: custom:battery-tracker-card
title: Suivi des Piles
```

La carte affichera la liste de vos capteurs, regroupés par pièce. Cliquer sur le bouton "Changée" ouvrira une boîte de dialogue vous permettant de confirmer ou de modifier la date du changement de pile.

### Le Service
Pour des cas d'usage avancés (comme des scripts ou des automatisations complexes), le service `battery_tracker.set_battery_changed_date` reste disponible.

**Exemple : Mettre à jour à une date spécifique via un script**
```yaml
service: battery_tracker.set_battery_changed_date
target:
  entity_id: sensor.votre_capteur_de_batterie
data:
  changed_at: '2025-01-15 18:00:00'
```

## Débogage

Pour activer les journaux de débogage pour cette intégration, ajoutez ce qui suit à votre fichier `configuration.yaml` :

```yaml
logger:
  default: info
  logs:
    custom_components.battery_tracker: debug
```