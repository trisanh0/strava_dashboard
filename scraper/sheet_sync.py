import csv
import io
import logging
import time
import urllib.request
from typing import Any, Dict, List, Set
import requests

from scraper.config import SHEET_WEBHOOK_URL, WEBHOOK_SECRET_KEY, SHEET_CSV_URL

logger = logging.getLogger(__name__)


class SheetSyncError(Exception):
    """Raised when reading existing IDs or appending rows to Google Sheets fails."""


class SheetSync:
    def __init__(self, webhook_url: str = "", secret_key: str = "", csv_url: str = ""):
        self.webhook_url = webhook_url or SHEET_WEBHOOK_URL
        self.secret_key = secret_key or WEBHOOK_SECRET_KEY
        self.csv_url = csv_url or SHEET_CSV_URL

    def get_existing_ids(self) -> Set[str]:
        """Fetches already logged unique activity IDs from Google Sheet webhook or published CSV.
        Raises SheetSyncError if authentication fails or both sources are unavailable.
        """
        errors: List[str] = []

        if self.webhook_url:
            url = f"{self.webhook_url}?action=get_ids&secret={self.secret_key}"
            max_attempts = 2
            for attempt in range(1, max_attempts + 1):
                try:
                    res = requests.get(url, timeout=15)
                except requests.RequestException as e:
                    err = f"Webhook request error: {e}"
                    logger.warning(f"{err} (attempt {attempt}/{max_attempts})")
                    errors.append(err)
                    if attempt < max_attempts:
                        time.sleep(2.0)
                    continue

                if res.status_code >= 500:
                    err = f"Webhook HTTP {res.status_code}"
                    logger.warning(f"{err} (attempt {attempt}/{max_attempts})")
                    errors.append(err)
                    if attempt < max_attempts:
                        time.sleep(2.0)
                    continue

                if res.status_code == 200:
                    try:
                        data = res.json()
                    except ValueError as e:
                        err = f"Webhook returned invalid JSON: {e}"
                        logger.warning(f"{err}, trying published CSV...")
                        errors.append(err)
                        break

                    if not isinstance(data, dict):
                        err = "Webhook returned unexpected non-object JSON"
                        logger.warning(f"{err}, trying published CSV...")
                        errors.append(err)
                        break

                    if data.get("success") is False:
                        msg = str(data.get("error") or "Unknown webhook error")
                        if "unauthorized" in msg.lower():
                            raise SheetSyncError(f"Apps Script webhook rejected get_ids (check WEBHOOK_SECRET_KEY): {msg}")
                        err = f"Webhook get_ids returned success=false: {msg}"
                        logger.warning(f"{err}, trying published CSV...")
                        errors.append(err)
                        break

                    if data.get("success") is True and "existingIds" in data:
                        ids = {str(x).strip() for x in data["existingIds"] if str(x).strip()}
                        logger.info(f"Retrieved {len(ids)} existing activity IDs from Google Sheet webhook.")
                        return ids

                    err = "Webhook response missing existingIds"
                    logger.warning(f"{err}, trying published CSV...")
                    errors.append(err)
                    break

                err = f"Webhook HTTP {res.status_code}"
                logger.warning(f"Failed to fetch IDs via webhook ({err}), trying published CSV...")
                errors.append(err)
                break

        # Fallback: Read directly from published Google Sheet CSV
        if self.csv_url:
            try:
                req = urllib.request.Request(self.csv_url, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=12) as resp:
                    reader = csv.DictReader(io.StringIO(resp.read().decode("utf-8")))
                    if not reader.fieldnames or "ID" not in reader.fieldnames:
                        raise SheetSyncError("Published Google Sheet CSV is missing 'ID' column.")
                    ids = {str(r.get("ID", "")).strip() for r in reader if str(r.get("ID", "")).strip()}
                    logger.info(f"Retrieved {len(ids)} existing activity IDs from published Google Sheet CSV.")
                    return ids
            except SheetSyncError:
                raise
            except Exception as e:
                err = f"Published CSV error: {e}"
                logger.error(err)
                errors.append(err)

        detail = f" Details: {'; '.join(errors)}" if errors else ""
        raise SheetSyncError(
            "Could not retrieve existing IDs from either Apps Script webhook or published CSV." + detail
        )

    def append_activities(self, activities: List[Dict[str, Any]]) -> tuple[int, Set[str]]:
        """Sends newly scraped activities to Apps Script webhook to append to Data tab.
        Returns (added_count, set_of_added_ids).
        Raises SheetSyncError on HTTP/network failure or webhook error response.
        """
        if not activities:
            return 0, set()
        if not self.webhook_url:
            raise SheetSyncError("SHEET_WEBHOOK_URL is not configured.")

        rows = [
            [
                act["unique_id"],
                act["first_name"],
                act["team"],
                act["date"],
                act["distance_km"],
                act["effective_distance_km"],
                act["duration_min"],
                act["pace"],
                act["elevation"],
                act["activity_type"],
            ]
            for act in activities
        ]

        payload = {
            "secret": self.secret_key,
            "action": "append_rows",
            "rows": rows,
        }

        max_attempts = 2
        last_err = ""
        for attempt in range(1, max_attempts + 1):
            try:
                res = requests.post(self.webhook_url, json=payload, timeout=20)
            except requests.RequestException as e:
                last_err = f"Error appending activities to Google Sheet: {e}"
                logger.warning(f"{last_err} (attempt {attempt}/{max_attempts})")
                if attempt < max_attempts:
                    time.sleep(2.0)
                continue

            if res.status_code >= 500:
                last_err = f"Apps Script webhook error appending rows: HTTP {res.status_code} - {res.text}"
                logger.warning(f"{last_err} (attempt {attempt}/{max_attempts})")
                if attempt < max_attempts:
                    time.sleep(2.0)
                continue

            if res.status_code != 200:
                raise SheetSyncError(
                    f"Apps Script webhook error appending rows: HTTP {res.status_code} - {res.text}"
                )

            try:
                data = res.json()
            except ValueError as e:
                raise SheetSyncError(f"Apps Script webhook returned invalid JSON on append_rows: {e}") from e

            if not isinstance(data, dict):
                raise SheetSyncError("Apps Script webhook returned unexpected non-object JSON on append_rows.")

            if data.get("success") is False:
                raise SheetSyncError(
                    f"Apps Script webhook rejected append_rows: {data.get('error') or 'Unknown error'}"
                )

            added_count = int(data.get("addedCount", 0))
            added_ids = {str(x) for x in data.get("addedIds", [])}
            logger.info(f"Successfully appended {added_count} new rows to Google Sheet.")
            return added_count, added_ids

        raise SheetSyncError(last_err or "Failed to append activities to Google Sheet.")
