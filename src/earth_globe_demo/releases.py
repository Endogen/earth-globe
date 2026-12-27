import json
import re
import urllib.request
from http.client import HTTPException
from threading import Lock
from time import monotonic


LATEST_RELEASE = "https://api.github.com/repos/Endogen/earth-globe/releases/latest"
APK_NAME = "earth-tracker.apk"
VERSION = r"([0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9})"


def reported_version(user_agent: str) -> str | None:
    match = re.fullmatch(rf"EarthTrackerAndroid/{VERSION}", user_agent)
    return match[1] if match else None


def _fetch_version() -> str | None:
    try:
        with urllib.request.urlopen(LATEST_RELEASE, timeout=4) as response:
            release = json.load(response)
        if not any(asset["name"] == APK_NAME for asset in release["assets"]):
            return None
        match = re.fullmatch(rf"(?:android-)?v?{VERSION}", release["tag_name"])
        return match[1] if match else None
    except (OSError, HTTPException, ValueError, KeyError, TypeError):
        return None


class ApkReleaseCache:
    """Share a GitHub lookup across browsers without delaying normal device polling."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._expires = 0.0
        self._version: str | None = None

    def latest_version(self) -> str | None:
        with self._lock:
            if monotonic() >= self._expires:
                self._version = _fetch_version()
                self._expires = monotonic() + (300 if self._version else 60)
            return self._version
