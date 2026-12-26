#!/usr/bin/env python3
"""
Store Git — collecteur de métadonnées GitHub.

Lit `apps.txt` (une URL de dépôt GitHub par ligne), interroge l'API GitHub
pour chaque dépôt et sa dernière Release, classe les fichiers téléchargeables
par système d'exploitation selon leur extension (Android et Windows
pour l'instant), puis écrit le catalogue
dans `data/store.json`.

Bibliothèque standard uniquement : aucune dépendance à installer.
Un jeton optionnel peut être fourni via la variable d'environnement
GITHUB_TOKEN (recommandé en CI pour relever la limite de l'API :
60 requêtes/h en anonyme, 5 000/h avec jeton).

Usage :
    python3 scraper.py [--apps apps.txt] [--out data/store.json]
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

try:
    from descriptions import DESCRIPTIONS_AR
except ImportError:  # descriptions.py absent : repli sur la description GitHub
    DESCRIPTIONS_AR = {}

API_ROOT = "https://api.github.com"
USER_AGENT = "StoreGit/1.0 (+https://github.com)"

# Classification des fichiers téléchargeables par OS, selon l'extension.
# L'ordre définit aussi l'ordre d'affichage dans l'interface.
# Périmètre actuel : Android et Windows uniquement.
# Pour réactiver macOS/Linux plus tard, décommenter les deux lignes
# ci-dessous et rajouter les filtres correspondants dans app.js.
PLATFORM_EXTENSIONS: dict[str, tuple[str, ...]] = {
    "android": (".apk",),
    "windows": (".exe", ".msi", ".msix", ".msixbundle"),
    # "macos": (".dmg", ".pkg"),
    # "linux": (".appimage", ".deb", ".rpm"),
}

# Extensions connues mais hors catalogue (sources, symboles de debug, etc.) :
# elles sont simplement ignorées plutôt que classées à tort.
REPO_URL_RE = re.compile(
    r"^(?:https?://)?(?:www\.)?github\.com/([^/\s]+)/([^/\s#?]+?)(?:\.git)?/?$",
    re.IGNORECASE,
)


def parse_repo_url(line: str) -> tuple[str, str] | None:
    """Extrait (owner, repo) d'une URL GitHub, ou None si la ligne est invalide."""
    match = REPO_URL_RE.match(line.strip())
    if not match:
        return None
    return match.group(1), match.group(2)


def read_apps_file(path: Path) -> list[tuple[str, str]]:
    """Lit apps.txt en ignorant lignes vides, commentaires et doublons."""
    repos: list[tuple[str, str]] = []
    seen: set[str] = set()
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        parsed = parse_repo_url(line)
        if parsed is None:
            print(f"  ! Ligne ignorée (URL GitHub non reconnue) : {line}", file=sys.stderr)
            continue
        key = f"{parsed[0]}/{parsed[1]}".lower()
        if key not in seen:
            seen.add(key)
            repos.append(parsed)
    return repos


class GitHubClient:
    """Client minimal pour l'API REST GitHub (lecture seule)."""

    def __init__(self, token: str | None = None) -> None:
        self.token = token or os.environ.get("GITHUB_TOKEN") or None

    def get_json(self, path: str) -> dict | list | None:
        """GET sur l'API. Retourne None sur 404 (ex. dépôt sans Release)."""
        request = urllib.request.Request(
            f"{API_ROOT}{path}",
            headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": USER_AGENT,
                "X-GitHub-Api-Version": "2022-11-28",
                **({"Authorization": f"Bearer {self.token}"} if self.token else {}),
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            if error.code in (403, 429):
                raise RuntimeError(
                    "Limite de l'API GitHub atteinte. Définis GITHUB_TOKEN "
                    "pour passer de 60 à 5 000 requêtes/heure."
                ) from error
            raise RuntimeError(f"API GitHub : HTTP {error.code} sur {path}") from error
        except urllib.error.URLError as error:
            raise RuntimeError(f"Réseau injoignable pour {path} : {error.reason}") from error


def classify_asset(filename: str) -> str | None:
    """Retourne la plateforme d'un fichier selon son extension, ou None."""
    lowered = filename.lower()
    for platform, extensions in PLATFORM_EXTENSIONS.items():
        if lowered.endswith(extensions):
            return platform
    return None


def empty_downloads() -> dict[str, list[dict]]:
    return {platform: [] for platform in PLATFORM_EXTENSIONS}


def collect_downloads(release: dict | None) -> dict[str, list[dict]]:
    """Classe les assets d'une Release par plateforme."""
    downloads = empty_downloads()
    if not release:
        return downloads
    for asset in release.get("assets", []):
        platform = classify_asset(asset.get("name", ""))
        if platform is None:
            continue
        downloads[platform].append(
            {
                "name": asset["name"],
                "url": asset["browser_download_url"],
                "size": asset.get("size"),
                "download_count": asset.get("download_count"),
                "content_type": asset.get("content_type"),
                "updated_at": asset.get("updated_at"),
            }
        )
    for files in downloads.values():
        files.sort(key=lambda f: f["name"].lower())
    return downloads


# Sigles connus, pour ne pas afficher « Vlc » ou « Gimp ».
KNOWN_NAMES = {
    "vlc": "VLC",
    "gimp": "GIMP",
    "obs-studio": "OBS Studio",
    "thunderbird-android": "Thunderbird Android",
    "brave-browser": "Brave",
    "tdesktop": "Telegram Desktop",
    "keepassxc": "KeePassXC",
    "handbrake": "HandBrake",
    "musescore": "MuseScore",
    "newpipe": "NewPipe",
    "localsend": "LocalSend",
    "qbittorrent": "qBittorrent",
    "jellyfin-media-player": "Jellyfin",
    "jellyfin-desktop": "Jellyfin",
    "peazip": "PeaZip",
    "notepad-plus-plus": "Notepad++",
    "vscodium": "VSCodium",
    "7zip": "7-Zip",
    "keepassdx": "KeePassDX",
    "rustdesk": "RustDesk",
    "sharex": "ShareX",
    "git": "Git for Windows",
    "libretube": "LibreTube",
    "element-x-android": "Element X",
    "simplex-chat": "SimpleX",
    # Nom complet quand le nom du dépôt seul est ambigu (ex. « android ») :
    "nextcloud/android": "Nextcloud",
    "chainner": "chaiNNer",
    "siyuan": "SiYuan",
    "novelwriter": "novelWriter",
    "koreader": "KOReader",
    "koboldcpp": "KoboldCpp",
    "cherry-studio": "Cherry Studio",
    "pocketpal-ai": "PocketPal AI",
    "espeak-ng": "eSpeak NG",
    "subtitleedit": "Subtitle Edit",
    "openshot-qt": "OpenShot",
    "open-video-editor": "Open Video Editor",
    "vidcutter": "VidCutter",
    "desktop/desktop": "GitHub Desktop",
    "sqlitebrowser": "DB Browser for SQLite",
    "podman-desktop": "Podman Desktop",
    "microsoft/terminal": "Windows Terminal",
    "winmerge": "WinMerge",
    "gdevelop": "GDevelop",
    "arduino-ide": "Arduino IDE",
    "dbeaver": "DBeaver",
    "yt-dlp": "yt-dlp",
}


def pretty_name(repo_name: str, full_name: str = "") -> str:
    """« obs-studio » -> « OBS Studio », sans écraser les noms déjà stylisés."""
    if full_name.lower() in KNOWN_NAMES:
        return KNOWN_NAMES[full_name.lower()]
    if repo_name.lower() in KNOWN_NAMES:
        return KNOWN_NAMES[repo_name.lower()]
    if any(char.isupper() for char in repo_name):
        return repo_name.replace("-", " ").replace("_", " ")
    return repo_name.replace("-", " ").replace("_", " ").title()


def collect_app(client: GitHubClient, owner: str, repo: str) -> dict | None:
    """Récupère les métadonnées d'un dépôt et de sa dernière Release."""
    data = client.get_json(f"/repos/{owner}/{repo}")
    if not isinstance(data, dict):
        print(f"  ! Dépôt introuvable : {owner}/{repo}", file=sys.stderr)
        return None

    release = client.get_json(f"/repos/{owner}/{repo}/releases/latest")
    if not isinstance(release, dict):
        release = None

    downloads = collect_downloads(release)
    license_info = data.get("license") or {}
    owner_info = data.get("owner") or {}

    return {
        "id": data["full_name"],
        "name": pretty_name(data["name"], data["full_name"]),
        "repo_name": data["name"],
        "full_name": data["full_name"],
        "description": data.get("description") or "",
        "description_ar": DESCRIPTIONS_AR.get(data["full_name"].lower()),
        "url": data["html_url"],
        "homepage": data.get("homepage") or None,
        "icon": owner_info.get("avatar_url"),
        "author": owner_info.get("login"),
        "author_url": owner_info.get("html_url"),
        "stars": data.get("stargazers_count", 0),
        "forks": data.get("forks_count", 0),
        "watchers": data.get("subscribers_count", 0),
        "open_issues": data.get("open_issues_count", 0),
        "language": data.get("language"),
        "topics": data.get("topics", []),
        # GitHub renvoie NOASSERTION/Other quand la licence n'est pas reconnue.
        "license": (
            license_info.get("spdx_id")
            if license_info.get("spdx_id") not in (None, "NOASSERTION")
            else None
        ),
        "license_name": license_info.get("name"),
        "created_at": data.get("created_at"),
        "updated_at": data.get("updated_at"),
        "pushed_at": data.get("pushed_at"),
        "archived": data.get("archived", False),
        "latest_version": release.get("tag_name") if release else None,
        "release_name": release.get("name") if release else None,
        "release_date": release.get("published_at") if release else None,
        "release_url": release.get("html_url") if release else None,
        "release_notes": (release.get("body") or "")[:4000] if release else "",
        "platforms": [p for p, files in downloads.items() if files],
        "downloads": downloads,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Génère data/store.json depuis apps.txt")
    parser.add_argument("--apps", default="apps.txt", help="Fichier des URLs de dépôts")
    parser.add_argument("--out", default="data/store.json", help="Fichier JSON de sortie")
    args = parser.parse_args()

    # Chemins relatifs au dossier du script : le collecteur fonctionne
    # aussi bien en local, dans Codespaces qu'en GitHub Actions.
    base_dir = Path(__file__).resolve().parent
    apps_path = (base_dir / args.apps) if not Path(args.apps).is_absolute() else Path(args.apps)
    out_path = (base_dir / args.out) if not Path(args.out).is_absolute() else Path(args.out)

    if not apps_path.exists():
        print(f"Fichier introuvable : {apps_path}", file=sys.stderr)
        return 1

    repos = read_apps_file(apps_path)
    if not repos:
        print("Aucun dépôt valide dans apps.txt", file=sys.stderr)
        return 1

    # Catalogue précédent, utilisé en repli si l'API est injoignable/saturée.
    previous: dict[str, dict] = {}
    if out_path.exists():
        try:
            old = json.loads(out_path.read_text(encoding="utf-8"))
            previous = {a["id"].lower(): a for a in old.get("apps", [])}
        except (json.JSONDecodeError, KeyError, TypeError):
            previous = {}

    client = GitHubClient()
    apps: list[dict] = []
    failures = 0
    for owner, repo in repos:
        print(f"→ {owner}/{repo}")
        try:
            app = collect_app(client, owner, repo)
        except RuntimeError as error:
            cached = previous.get(f"{owner}/{repo}".lower())
            if cached is None:
                print(f"  ! {error}", file=sys.stderr)
                failures += 1
                continue
            print(f"  ! {error} Entrée précédente conservée.", file=sys.stderr)
            app = dict(cached)
            app["downloads"] = {
                platform: cached.get("downloads", {}).get(platform, [])
                for platform in PLATFORM_EXTENSIONS
            }
            app["platforms"] = [p for p, f in app["downloads"].items() if f]
        if app:
            platforms = ", ".join(app["platforms"]) or "aucun binaire"
            print(f"  ✓ {app['name']} — {app['latest_version'] or 'sans release'} ({platforms})")
            apps.append(app)

    apps.sort(key=lambda a: a["stars"], reverse=True)
    catalogue = {
        "generated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "count": len(apps),
        "apps": apps,
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps(catalogue, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"\n✓ {len(apps)} application(s) écrite(s) dans {out_path}")
    if failures:
        print(f"! {failures} dépôt(s) non récupéré(s) (voir ci-dessus).", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
