# Store Git

Catalogue d'applications **open-source** inspiré de F-Droid, qui importe
automatiquement ses données depuis **GitHub** : métadonnées des dépôts,
dernière version publiée et fichiers téléchargeables classés par OS.

> **Périmètre actuel : Android (`.apk`) et Windows (`.exe`/`.msi`/`.msix`) uniquement.**
> macOS et Linux sont en pause ; pour les réactiver, décommenter leurs lignes
> dans `PLATFORM_EXTENSIONS` (`scraper.py`), rajouter leurs filtres dans
> `PLATFORMS` (`app.js`), puis relancer `python3 scraper.py`.

## Structure

```
store-git/
├── apps.txt                              # URLs des dépôts GitHub à cataloguer
├── scraper.py                            # Collecteur (Python, bibliothèque standard)
├── index.html                            # Interface web
├── style.css                             # Styles complémentaires
├── app.js                                # Recherche, filtres, vue détaillée
├── data/store.json                       # Catalogue généré (ne pas éditer à la main)
├── .devcontainer/devcontainer.json       # GitHub Codespaces (port 8000)
└── .github/workflows/update-store.yml    # Mise à jour auto toutes les 6 heures
```

## Démarrage rapide

### Dans GitHub Codespaces

1. Ouvre le dépôt dans Codespaces (*Code → Codespaces → Create codespace*).
2. Le conteneur lance `python3 scraper.py` à la création et prépare le port **8000**.
3. Démarre le serveur dans le terminal :

   ```bash
   python3 -m http.server 8000 --bind 0.0.0.0
   ```

4. Codespaces affiche une notification : clique sur **Open in Browser**
   (ou onglet *Ports* → port 8000 → icône globe). L'interface utilise uniquement
   des chemins relatifs (`data/store.json`), donc la redirection de ports
   `https://<codespace>-8000.app.github.dev` fonctionne sans configuration.

### En local

```bash
python3 scraper.py
python3 -m http.server 8000 --bind 0.0.0.0
# puis http://localhost:8000
```

> Un serveur HTTP est nécessaire : ouvrir `index.html` en `file://` bloque
> le `fetch("data/store.json")` dans la plupart des navigateurs.

## Ajouter une application

Ajoute l'URL du dépôt GitHub dans `apps.txt`, une par ligne :

```
https://github.com/owner/repo
```

Puis relance `python3 scraper.py`. Sur GitHub, le push de `apps.txt`
déclenche aussi le workflow de mise à jour.

## Le collecteur

- Bibliothèque standard uniquement, aucune dépendance.
- Pour chaque dépôt : nom, description, étoiles, auteur, licence, sujets,
  langage, et la **dernière Release** (version, date, notes, assets).
- Les assets sont classés par extension ; les archives de sources et
  symboles de debug sont ignorés.
- Jeton optionnel via `GITHUB_TOKEN` (60 requêtes/h en anonyme,
  5 000/h avec jeton). En GitHub Actions, le jeton est fourni automatiquement.
- Certains projets (VLC, GIMP…) ne publient pas leurs binaires Android/Windows
  dans les Releases GitHub : ils sont commentés dans `apps.txt` pour l'instant,
  prêts à être réactivés.

## Automatisation

`.github/workflows/update-store.yml` exécute `scraper.py` **toutes les
6 heures**, à chaque modification de `apps.txt`/`scraper.py`, et manuellement
depuis l'onglet *Actions*. Si `data/store.json` a changé, il est committé
et poussé automatiquement.

Le dossier peut ensuite être publié tel quel sur **GitHub Pages**
(*Settings → Pages → Deploy from a branch*) : le catalogue se met à jour
tout seul, sans serveur.
