"""
Picnic-Connector für die Wochenküche.

Ein kleiner MCP-Server, den du in Claude als eigenen Connector einbindest. Claude kann damit
bei Picnic Produkte suchen, den Warenkorb ansehen und Artikel hineinlegen oder entfernen.
Bestellen und bezahlen kann der Connector nicht – das machst du immer selbst in der Picnic-App.

Einstellungen (als Umgebungsvariablen beim Hosting-Anbieter eintragen):
  PUBLIC_URL           Öffentliche Adresse des Dienstes, z. B. https://picnic-wochenkueche.onrender.com
  CONNECTOR_PASSWORT   Dein eigenes Passwort für die Anmeldung in Claude (frei wählbar, lang)
  SIGNING_KEY          Langer Zufallswert, signiert die Anmeldungen (einmal erzeugen, nie teilen)
  PICNIC_AUTH_TOKEN    Picnic-Sitzung vom Mac (Inhalt von ~/.picnic_wochenkueche_token)
  PICNIC_COUNTRY       optional, Standard DE
  FIREBASE_SERVICE_ACCOUNT  optional: Dienstkonto-Schlüssel (JSON) der Haushalts-App. Damit speichert die
                       Wochenküche Plan, Rezepte, Vorrat und Einkaufsliste in die Haushalts-App.
  HAUSHALT_ID          optional: Haushalt in der App, falls es mehrere gibt

Sicherheit:
  - Dein Picnic-Passwort liegt nirgends auf dem Server, nur die Sitzung. Änderst du dein
    Picnic-Passwort, ist sie sofort ungültig.
  - Claude muss sich mit CONNECTOR_PASSWORT anmelden. Änderst du das Passwort oder den
    SIGNING_KEY, sind alle bisherigen Anmeldungen ungültig.
  - Anmeldungen sind signiert statt gespeichert, deshalb überstehen sie Neustarts des Servers.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import html
import json
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any
from urllib.parse import urlparse

import anyio
from pydantic import AnyUrl, BaseModel, Field
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse, Response

from mcp.server.auth.provider import (
    AccessToken,
    AuthorizationCode,
    AuthorizationParams,
    RefreshToken,
    RegistrationError,
    TokenError,
    construct_redirect_uri,
)
from mcp.server.auth.settings import AuthSettings, ClientRegistrationOptions, RevocationOptions
from mcp.server.mcpserver import MCPServer
from mcp.shared.auth import OAuthClientInformationFull, OAuthToken

# ------------------------------------------------------------------ Einstellungen
# Render setzt RENDER_EXTERNAL_URL automatisch; andere Anbieter brauchen PUBLIC_URL.
PUBLIC_URL = (os.environ.get("PUBLIC_URL") or os.environ.get("RENDER_EXTERNAL_URL") or "http://localhost:8000").rstrip("/")
PASSWORT = os.environ.get("CONNECTOR_PASSWORT", "")
SIGNING_KEY = os.environ.get("SIGNING_KEY", "")
PICNIC_TOKEN = os.environ.get("PICNIC_AUTH_TOKEN", "").strip()
PICNIC_COUNTRY = os.environ.get("PICNIC_COUNTRY", "DE")
MCP_PATH = "/mcp"
SCOPE = "picnic"

ACCESS_TTL = 30 * 24 * 3600      # 30 Tage: seltene Erneuerung, auch wenn der Server gerade schläft
REFRESH_TTL = 365 * 24 * 3600
CODE_TTL = 300
LOGIN_TTL = 900

ALLOWED_REDIRECTS = re.compile(
    r"^(https://claude\.ai/api/mcp/auth_callback"
    r"|https://claude\.com/api/mcp/auth_callback"
    r"|http://(localhost|127\.0\.0\.1)(:\d+)?/callback)$"
)

if not PASSWORT or len(PASSWORT) < 10:
    raise SystemExit("CONNECTOR_PASSWORT fehlt oder ist kürzer als 10 Zeichen.")
if not SIGNING_KEY or len(SIGNING_KEY) < 32:
    raise SystemExit("SIGNING_KEY fehlt oder ist kürzer als 32 Zeichen.")

# Passwort fließt in den Schlüssel ein: neues Passwort = alle alten Anmeldungen ungültig.
_KEY = hmac.new(SIGNING_KEY.encode(), PASSWORT.encode(), hashlib.sha256).digest()


# ------------------------------------------------------------------ Signierte Werte
def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def sign(payload: dict[str, Any]) -> str:
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    mac = _b64(hmac.new(_KEY, body.encode(), hashlib.sha256).digest())
    return f"{body}.{mac}"


def unsign(token: str, typ: str) -> dict[str, Any] | None:
    try:
        body, mac = token.split(".", 1)
        expected = _b64(hmac.new(_KEY, body.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(mac, expected):
            return None
        data = json.loads(_unb64(body))
    except Exception:
        return None
    if data.get("typ") != typ:
        return None
    if data.get("exp") is not None and data["exp"] < time.time():
        return None
    return data


def client_secret_for(client_id: str) -> str:
    return _b64(hmac.new(_KEY, b"secret:" + client_id.encode(), hashlib.sha256).digest())


# ------------------------------------------------------------------ OAuth-Anbieter
_used_codes: dict[str, float] = {}
_login_failures: list[float] = []


class EinNutzerOAuth:
    """OAuth für genau einen Nutzer: Anmeldung mit CONNECTOR_PASSWORT, alles zustandslos signiert."""

    async def get_client(self, client_id: str) -> OAuthClientInformationFull | None:
        data = unsign(client_id, "client")
        if not data:
            return None
        meta = data["meta"]
        secret = client_secret_for(client_id) if meta.get("token_endpoint_auth_method") != "none" else None
        return OAuthClientInformationFull.model_validate({**meta, "client_id": client_id, "client_secret": secret})

    async def register_client(self, client_info: OAuthClientInformationFull) -> None:
        uris = [str(u) for u in (client_info.redirect_uris or [])]
        if not uris or not all(ALLOWED_REDIRECTS.match(u) for u in uris):
            raise RegistrationError(
                error="invalid_redirect_uri",
                error_description="Dieser Connector akzeptiert nur Claude als Anwendung.",
            )
        meta = client_info.model_dump(
            mode="json",
            exclude={"client_id", "client_secret", "client_id_issued_at", "client_secret_expires_at"},
            exclude_none=True,
        )
        client_id = sign({"typ": "client", "meta": meta, "n": secrets.token_hex(4)})
        client_info.client_id = client_id
        if client_info.token_endpoint_auth_method != "none":
            client_info.client_secret = client_secret_for(client_id)

    async def authorize(self, client: OAuthClientInformationFull, params: AuthorizationParams) -> str:
        pending = sign({
            "typ": "login",
            "exp": int(time.time()) + LOGIN_TTL,
            "client_id": client.client_id,
            "redirect_uri": str(params.redirect_uri),
            "explicit": params.redirect_uri_provided_explicitly,
            "challenge": params.code_challenge,
            "state": params.state,
            "scopes": params.scopes or [SCOPE],
            "resource": params.resource,
        })
        return f"{PUBLIC_URL}/anmelden?vorgang={pending}"

    async def load_authorization_code(self, client: OAuthClientInformationFull, authorization_code: str):
        data = unsign(authorization_code, "code")
        if not data or data["client_id"] != client.client_id or authorization_code in _used_codes:
            return None
        return AuthorizationCode(
            code=authorization_code,
            scopes=data["scopes"],
            expires_at=data["exp"],
            client_id=data["client_id"],
            code_challenge=data["challenge"],
            redirect_uri=AnyUrl(data["redirect_uri"]),
            redirect_uri_provided_explicitly=data["explicit"],
            resource=data.get("resource"),
            subject="jesco",
        )

    def _issue(self, client_id: str, scopes: list[str], resource: str | None) -> OAuthToken:
        now = int(time.time())
        access = sign({"typ": "access", "exp": now + ACCESS_TTL, "client_id": client_id,
                       "scopes": scopes, "resource": resource, "n": secrets.token_hex(4)})
        refresh = sign({"typ": "refresh", "exp": now + REFRESH_TTL, "client_id": client_id,
                        "scopes": scopes, "resource": resource, "n": secrets.token_hex(4)})
        return OAuthToken(access_token=access, token_type="Bearer", expires_in=ACCESS_TTL,
                          scope=" ".join(scopes), refresh_token=refresh)

    async def exchange_authorization_code(self, client: OAuthClientInformationFull, authorization_code: AuthorizationCode) -> OAuthToken:
        now = time.time()
        for code, exp in list(_used_codes.items()):
            if exp < now:
                _used_codes.pop(code, None)
        _used_codes[authorization_code.code] = authorization_code.expires_at
        return self._issue(client.client_id, authorization_code.scopes, authorization_code.resource)

    async def load_refresh_token(self, client: OAuthClientInformationFull, refresh_token: str):
        data = unsign(refresh_token, "refresh")
        if not data or data["client_id"] != client.client_id:
            return None
        return RefreshToken(token=refresh_token, client_id=data["client_id"], scopes=data["scopes"],
                            expires_at=data["exp"], resource=data.get("resource"), subject="jesco")

    async def exchange_refresh_token(self, client: OAuthClientInformationFull, refresh_token: RefreshToken, scopes: list[str]) -> OAuthToken:
        if not refresh_token:
            raise TokenError(error="invalid_grant", error_description="Anmeldung abgelaufen")
        return self._issue(client.client_id, scopes or refresh_token.scopes, refresh_token.resource)

    async def load_access_token(self, token: str) -> AccessToken | None:
        data = unsign(token, "access")
        if not data:
            return None
        return AccessToken(token=token, client_id=data["client_id"], scopes=data["scopes"],
                           expires_at=data["exp"], resource=data.get("resource"), subject="jesco")

    async def revoke_token(self, token) -> None:  # zustandslos: Widerruf über Passwortwechsel
        return None


# ------------------------------------------------------------------ Picnic-Zugriff
class PicnicFehler(Exception):
    pass


_picnic = None
_picnic_lock = threading.Lock()
_rate_lock = threading.Lock()
_last_call = [0.0]
MIN_ABSTAND = 0.4   # Sekunden zwischen zwei Anfragen an Picnic


def picnic():
    global _picnic
    if not PICNIC_TOKEN:
        raise PicnicFehler("PICNIC_AUTH_TOKEN ist beim Hosting nicht eingetragen.")
    with _picnic_lock:
        if _picnic is None:
            from python_picnic_api2 import PicnicAPI
            _picnic = PicnicAPI(auth_token=PICNIC_TOKEN, country_code=PICNIC_COUNTRY)
        return _picnic


def picnic_call(fn, what: str):
    """Ruft Picnic gedrosselt auf; bei leeren Antworten (Picnic bremst) wird gewartet und wiederholt."""
    last: Exception | None = None
    for wait in (0, 3, 10):
        if wait:
            time.sleep(wait)
        with _rate_lock:
            delta = time.time() - _last_call[0]
            if delta < MIN_ABSTAND:
                time.sleep(MIN_ABSTAND - delta)
            _last_call[0] = time.time()
        try:
            return fn(picnic())
        except PicnicFehler:
            raise
        except Exception as e:  # noqa: BLE001
            last = e
            text = str(e).lower()
            if "401" in text or "unauthor" in text or "auth" in text and "token" in text:
                raise PicnicFehler(
                    "Picnic hat die Sitzung abgelehnt. Auf dem Mac neu anmelden "
                    "(python3 picnic_sync.py abmelden, dann einen Probelauf starten) und das neue Token "
                    "beim Hosting als PICNIC_AUTH_TOKEN eintragen."
                ) from e
    raise PicnicFehler(f"{what}: Picnic antwortet gerade nicht ({last}). Bitte gleich nochmal versuchen.")


def find_in_raw(raw: Any, keys: list[str]) -> Any:
    stack = [raw]
    while stack:
        cur = stack.pop(0)
        if isinstance(cur, dict):
            for k in keys:
                v = cur.get(k)
                if v not in (None, "", [], {}):
                    return v
            stack.extend(cur.values())
        elif isinstance(cur, list):
            stack.extend(cur)
    return None


def euro(cents: Any) -> float | None:
    try:
        return round(int(cents) / 100, 2)
    except (TypeError, ValueError):
        return None


def tile_info(tile: Any) -> dict[str, Any] | None:
    raw = getattr(tile, "raw", None) or {}
    price = euro(getattr(tile, "display_price", None) or find_in_raw(raw, ["display_price", "price"]))
    if not getattr(tile, "id", None) or price is None:
        return None
    info = {
        "picnic_id": tile.id,
        "name": getattr(tile, "name", "") or find_in_raw(raw, ["name"]) or "",
        "packung": find_in_raw(raw, ["unit_quantity"]),
        "preis_eur": price,
    }
    grund = find_in_raw(raw, ["price_per_unit", "unit_quantity_sub"])
    if isinstance(grund, str):
        info["grundpreis"] = grund
    orig = euro(find_in_raw(raw, ["original_price"]))
    if orig and orig > price:
        info["statt_eur"] = orig
    return info


def cart_summary(cart: Any) -> dict[str, Any]:
    raw = getattr(cart, "raw", None) or {}
    positions = []
    for line in raw.get("items", []) or []:
        for art in line.get("items", []) or []:
            if art.get("type") not in (None, "ORDER_ARTICLE"):
                continue
            count = find_in_raw(line.get("decorators", []), ["quantity"]) or art.get("count") or 1
            positions.append({
                "picnic_id": art.get("id"),
                "name": art.get("name"),
                "packung": art.get("unit_quantity"),
                "anzahl": count,
                "preis_eur": euro(art.get("price")),
            })
    # Picnics eigene Summe ist unzuverlässig (mal 0, mal nur ein Teil) – deshalb selbst ausrechnen.
    summe = round(sum((p["preis_eur"] or 0) * int(p["anzahl"] or 1) for p in positions), 2)
    return {
        "artikel_gesamt": getattr(cart, "total_count", None),
        "summe_eur": summe,
        "positionen": positions,
        "hinweis": "Bestellen und Lieferzeit wählen in der Picnic-App.",
    }


# ------------------------------------------------------------------ Haushalts-App (Firestore)
# Die Wochenküche speichert hier eine Kopie ihrer Daten, damit sie in der Haushalts-App sichtbar sind.
# Zugriff über die Firestore-REST-Schnittstelle mit dem Dienstkonto – ohne zusätzliche Bibliotheken.
FB_SA_RAW = os.environ.get("FIREBASE_SERVICE_ACCOUNT", "").strip()
HAUSHALT_ID = os.environ.get("HAUSHALT_ID", "").strip()
_fb_lock = threading.Lock()
_fb_token: dict[str, Any] = {"token": "", "exp": 0.0}
_fb_hid: list[str] = [HAUSHALT_ID]


class HaushaltFehler(Exception):
    pass


def fb_account() -> dict[str, Any]:
    if not FB_SA_RAW:
        raise HaushaltFehler("FIREBASE_SERVICE_ACCOUNT ist beim Hosting nicht eingetragen.")
    try:
        sa = json.loads(FB_SA_RAW)
        assert sa.get("client_email") and sa.get("private_key") and sa.get("project_id")
        return sa
    except Exception as e:  # noqa: BLE001
        raise HaushaltFehler("FIREBASE_SERVICE_ACCOUNT ist kein gültiger Dienstkonto-Schlüssel (JSON-Datei komplett einfügen).") from e


def http_json(method: str, url: str, body: Any = None, headers: dict[str, str] | None = None, form: bool = False) -> Any:
    data = None
    h = dict(headers or {})
    if body is not None:
        if form:
            data = urllib.parse.urlencode(body).encode()
            h["Content-Type"] = "application/x-www-form-urlencoded"
        else:
            data = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        text = e.read().decode(errors="replace")[:300]
        if e.code == 404 and method == "GET":
            return None
        raise HaushaltFehler(f"Haushalts-App antwortet mit Fehler {e.code}: {text}") from e
    except urllib.error.URLError as e:
        raise HaushaltFehler(f"Haushalts-App nicht erreichbar: {e.reason}") from e


def fb_token() -> str:
    with _fb_lock:
        if _fb_token["token"] and _fb_token["exp"] - time.time() > 120:
            return _fb_token["token"]
        import jwt  # kommt mit dem MCP-Paket
        sa = fb_account()
        now = int(time.time())
        assertion = jwt.encode({"iss": sa["client_email"], "scope": "https://www.googleapis.com/auth/datastore",
                                "aud": "https://oauth2.googleapis.com/token", "iat": now, "exp": now + 3600},
                               sa["private_key"], algorithm="RS256")
        res = http_json("POST", "https://oauth2.googleapis.com/token",
                        {"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": assertion}, form=True)
        _fb_token["token"] = res["access_token"]
        _fb_token["exp"] = time.time() + float(res.get("expires_in", 3600))
        return _fb_token["token"]


def fb_base() -> str:
    return f"https://firestore.googleapis.com/v1/projects/{fb_account()['project_id']}/databases/(default)/documents"


def fb(method: str, path: str, body: Any = None) -> Any:
    return http_json(method, f"{fb_base()}/{path}", body, {"Authorization": f"Bearer {fb_token()}"})


def fb_plain(v: dict[str, Any]) -> Any:
    """Firestore-Wert in einfachen Python-Wert umwandeln."""
    if "stringValue" in v: return v["stringValue"]
    if "integerValue" in v: return int(v["integerValue"])
    if "doubleValue" in v: return float(v["doubleValue"])
    if "booleanValue" in v: return bool(v["booleanValue"])
    if "nullValue" in v: return None
    if "arrayValue" in v: return [fb_plain(x) for x in v["arrayValue"].get("values", [])]
    if "mapValue" in v: return {k: fb_plain(x) for k, x in v["mapValue"].get("fields", {}).items()}
    return None


def haushalt_id() -> str:
    if _fb_hid[0]:
        return _fb_hid[0]
    res = fb("GET", "households?pageSize=5&mask.fieldPaths=name") or {}
    docs = res.get("documents", [])
    if len(docs) != 1:
        raise HaushaltFehler("Es gibt mehrere oder keine Haushalte. Bitte HAUSHALT_ID beim Hosting eintragen.")
    _fb_hid[0] = docs[0]["name"].rsplit("/", 1)[-1]
    return _fb_hid[0]


# ------------------------------------------------------------------ MCP-Server
ANLEITUNG = """\
Picnic-Connector der Wochenküche (Jesco und Elena, Darmstadt). Damit füllst du den Picnic-Warenkorb.
Bestellen oder bezahlen kannst und sollst du nicht – das macht der Nutzer selbst in der Picnic-App.

So füllst du den Warenkorb aus einer Einkaufsliste:
1. produkte_suchen für alle Artikel aufrufen (höchstens 15 pro Aufruf, sonst aufteilen).
2. Für JEDEN Artikel einzeln entscheiden, welches Produkt und wie viele Packungen:
   - Es muss wirklich die Zutat sein: frisch oder natur, kein Fertiggericht, keine Babykost, kein Saft,
     Nektar, Aroma, Aufstrich oder Salat, keine Geschmacksrichtung (Skyr natur, nicht Pfirsich).
   - Packung nach Bedarf: Bei Verderblichem (Milchprodukte, Frischware, Fleisch, Brot) die günstigste
     Lösung für die benötigte Menge mit möglichst wenig Rest. 200 g Skyr heißt ein kleiner Becher, nicht
     1 kg, auch wenn der Kilopreis besser ist.
   - Bei Haltbarem (Trockenware, Konserven, Tiefkühl) darf die größere Packung mit besserem Grundpreis
     gewählt werden, wenn der Mehrpreis gering ist.
   - Bei sonst gleichwertigen Produkten das günstigere. Bio nur, wenn kaum teurer.
   - Anzahl so wählen, dass die benötigte Menge gedeckt ist.
   - Schau dir alle Treffer an, nicht nur die ersten: Picnic sortiert nicht nach Preis, günstige Eigenmarken
     stehen oft weiter hinten. Gibt es mehr Treffer als geliefert, bei Bedarf mit höherem max_treffer suchen.
   - Passt kein Treffer, mit einem anderen Suchbegriff nochmal suchen; sonst den Artikel als fehlend melden.
3. Mit in_warenkorb_legen alles in einem Aufruf hineinlegen.
4. Kurz zusammenfassen: gewählte Produkte, Summe, was fehlt. Der Nutzer prüft und bestellt in der App.
"""

auth_settings = AuthSettings(
    issuer_url=PUBLIC_URL,
    resource_server_url=f"{PUBLIC_URL}{MCP_PATH}",
    required_scopes=[SCOPE],
    client_registration_options=ClientRegistrationOptions(enabled=True, valid_scopes=[SCOPE], default_scopes=[SCOPE]),
    revocation_options=RevocationOptions(enabled=False),
    validate_token_resource=False,
)

server = MCPServer(
    name="Picnic Wochenküche",
    instructions=ANLEITUNG,
    auth_server_provider=EinNutzerOAuth(),
    auth=auth_settings,
)


class SuchArtikel(BaseModel):
    suchbegriff: str = Field(description="Was bei Picnic gesucht wird, z. B. 'Skyr natur' oder 'Rote Linsen'")
    menge: str | None = Field(default=None, description="Benötigte Menge, z. B. '200 g' oder '2 Stück' (nur zur Info)")
    max_treffer: int = Field(default=20, ge=5, le=40,
                             description="Wie viele Treffer zurückkommen (Standard 20). Höher, wenn die Auswahl unklar ist.")


class Position(BaseModel):
    picnic_id: str = Field(description="picnic_id aus produkte_suchen oder warenkorb_anzeigen")
    anzahl: int = Field(ge=1, le=20, description="Anzahl Packungen")


@server.tool(description=(
    "Sucht bei Picnic nach mehreren Artikeln auf einmal (höchstens 15 pro Aufruf). Liefert je Artikel bis zu "
    "20 Treffer (über max_treffer bis 40) in Picnics Reihenfolge mit picnic_id, Name, Packungsgröße, Preis in Euro und, falls vorhanden, Grundpreis und "
    "Streichpreis bei Angeboten. Die Treffer sind ungefiltert – du entscheidest, was passt."
))
async def produkte_suchen(artikel: list[SuchArtikel]) -> dict[str, Any]:
    if not artikel:
        return {"ergebnisse": []}
    if len(artikel) > 15:
        return {"fehler": "Bitte höchstens 15 Artikel pro Aufruf suchen und den Rest in einem weiteren Aufruf."}

    def run() -> list[dict[str, Any]]:
        out = []
        for a in artikel:
            term = " ".join(re.sub(r"[^\w ]|[\d_]", " ", a.suchbegriff).split())
            entry: dict[str, Any] = {"suchbegriff": a.suchbegriff, "menge": a.menge}
            if not term:
                entry["fehler"] = "leerer Suchbegriff"
            else:
                try:
                    result = picnic_call(lambda p: p.search(term), f"Suche „{term}“")
                    tiles = [t for t in (getattr(result, "items", None) or [])]
                    entry["treffer"] = [i for i in (tile_info(t) for t in tiles) if i][:a.max_treffer]
                    entry["treffer_insgesamt"] = len(tiles)
                except PicnicFehler as e:
                    entry["fehler"] = str(e)
            out.append(entry)
        return out

    return {"ergebnisse": await anyio.to_thread.run_sync(run)}


@server.tool(description="Details zu einem Picnic-Produkt: Preis, Streichpreis bei Angeboten, Packungsgröße, Grundpreis, Hersteller.")
async def produkt_details(picnic_id: str) -> dict[str, Any]:
    def run():
        art = picnic_call(lambda p: p.get_article(picnic_id), "Produktdetails")
        if not art:
            return {"fehler": "Produkt nicht gefunden"}
        price = euro(getattr(art, "price", None))
        orig = euro(getattr(art, "original_price", None))
        return {
            "picnic_id": art.id, "name": art.name, "hersteller": getattr(art, "producer", None),
            "packung": getattr(art, "unit_quantity", None), "grundpreis": getattr(art, "price_per_unit", None),
            "preis_eur": price, "statt_eur": orig if orig and price and orig > price else None,
        }
    try:
        return await anyio.to_thread.run_sync(run)
    except PicnicFehler as e:
        return {"fehler": str(e)}


@server.tool(description="Zeigt den aktuellen Picnic-Warenkorb mit Positionen und Summe.")
async def warenkorb_anzeigen() -> dict[str, Any]:
    try:
        cart = await anyio.to_thread.run_sync(lambda: picnic_call(lambda p: p.get_cart(), "Warenkorb"))
        return cart_summary(cart)
    except PicnicFehler as e:
        return {"fehler": str(e)}


@server.tool(description=(
    "Legt Produkte in den Picnic-Warenkorb (höchstens 60 Positionen pro Aufruf). Bestellt nichts. "
    "Gibt danach den Warenkorb zurück."
))
async def in_warenkorb_legen(positionen: list[Position]) -> dict[str, Any]:
    if len(positionen) > 60:
        return {"fehler": "Höchstens 60 Positionen pro Aufruf."}

    def run():
        fehler = []
        for pos in positionen:
            try:
                picnic_call(lambda p: p.add_product(pos.picnic_id, pos.anzahl), "Hinzufügen")
            except PicnicFehler as e:
                fehler.append({"picnic_id": pos.picnic_id, "fehler": str(e)})
        cart = picnic_call(lambda p: p.get_cart(), "Warenkorb")
        return {**cart_summary(cart), "nicht_hinzugefuegt": fehler}
    try:
        return await anyio.to_thread.run_sync(run)
    except PicnicFehler as e:
        return {"fehler": str(e)}


@server.tool(description="Entfernt Packungen aus dem Picnic-Warenkorb. Gibt danach den Warenkorb zurück.")
async def aus_warenkorb_entfernen(positionen: list[Position]) -> dict[str, Any]:
    def run():
        for pos in positionen:
            picnic_call(lambda p: p.remove_product(pos.picnic_id, pos.anzahl), "Entfernen")
        return cart_summary(picnic_call(lambda p: p.get_cart(), "Warenkorb"))
    try:
        return await anyio.to_thread.run_sync(run)
    except PicnicFehler as e:
        return {"fehler": str(e)}


@server.tool(description=(
    "Leert den kompletten Picnic-Warenkorb, auch Artikel, die der Nutzer selbst hineingelegt hat. "
    "Nur aufrufen, wenn der Nutzer das ausdrücklich verlangt, und dann bestaetigt=true setzen."
))
async def warenkorb_leeren(bestaetigt: bool) -> dict[str, Any]:
    if not bestaetigt:
        return {"fehler": "Nicht geleert: bestaetigt muss true sein, und der Nutzer muss es ausdrücklich wollen."}
    try:
        cart = await anyio.to_thread.run_sync(lambda: picnic_call(lambda p: p.clear_cart(), "Leeren"))
        return cart_summary(cart)
    except PicnicFehler as e:
        return {"fehler": str(e)}


@server.tool(description=(
    "Wochenküche → Haushalts-App: speichert den aktuellen Stand (Wochenplan, Einkaufsliste, Vorrat, Rezepte) "
    "als JSON in die Haushalts-App. Nur von der Wochenküche aufzurufen."
))
async def kueche_speichern(
    stand: dict[str, Any] | None = None,
    fotos: dict[str, str] | None = None,
    einkauf_erledigt: list[str] | None = None,
) -> dict[str, Any]:
    """stand: kompletter Stand. fotos: Rezept-id → Vorschaubild als data:image/jpeg-URL ("" = löschen).
    einkauf_erledigt: ids von Artikeln der Einkaufsliste der Haushalts-App, die bestellt wurden."""
    text = json.dumps(stand, ensure_ascii=False, separators=(",", ":")) if stand is not None else None
    if text is not None and len(text.encode()) > 900_000:
        return {"fehler": "Der Stand ist zu groß für die Haushalts-App (über 900 kB)."}
    fotos = fotos or {}
    for rid, data in fotos.items():
        if not re.fullmatch(r"[A-Za-z0-9_+-]{1,80}", rid):
            return {"fehler": f"Ungültige Rezept-id: {rid}"}
        if data and (not data.startswith("data:image/jpeg;base64,") or len(data) > 200_000):
            return {"fehler": "Fotos müssen kleine JPEG-Vorschaubilder sein (höchstens 200 kB)."}
    ids = [i for i in (einkauf_erledigt or []) if re.fullmatch(r"[A-Za-z0-9_-]{1,64}", i)]

    def run():
        hid = haushalt_id()
        now = str(int(time.time() * 1000))
        if text is not None:
            fb("PATCH", f"households/{hid}/kueche/stand",
               {"fields": {"json": {"stringValue": text}, "aktualisiert": {"integerValue": now}}})
        for rid, data in fotos.items():
            if data:
                fb("PATCH", f"households/{hid}/kuecheFotos/{rid}", {"fields": {"data": {"stringValue": data}}})
            else:
                try:
                    fb("DELETE", f"households/{hid}/kuecheFotos/{rid}")
                except HaushaltFehler:
                    pass
        for i in ids:
            try:
                fb("PATCH", f"households/{hid}/shopping/{i}?updateMask.fieldPaths=done&updateMask.fieldPaths=doneAt"
                            f"&currentDocument.exists=true",
                   {"fields": {"done": {"booleanValue": True}, "doneAt": {"integerValue": now}}})
            except HaushaltFehler:
                pass
        return {"ok": True, "bytes": len(text.encode()) if text else 0, "fotos": len(fotos), "erledigt": len(ids)}
    try:
        return await anyio.to_thread.run_sync(run)
    except HaushaltFehler as e:
        return {"fehler": str(e)}


@server.tool(description=(
    "Haushalts-App → Wochenküche: holt Änderungen, die in der Haushalts-App gemacht wurden (Gericht gekocht, "
    "Vorrat geändert, abgehakt), löscht sie danach dort und liefert die offenen Artikel der gemeinsamen "
    "Einkaufsliste. Nur von der Wochenküche aufzurufen."
))
async def kueche_aenderungen_holen() -> dict[str, Any]:
    def run():
        hid = haushalt_id()
        res = fb("GET", f"households/{hid}/kuecheAenderungen?pageSize=200") or {}
        out = []
        for d in res.get("documents", []):
            item = {k: fb_plain(v) for k, v in d.get("fields", {}).items()}
            item["id"] = d["name"].rsplit("/", 1)[-1]
            out.append(item)
            fb("DELETE", d["name"].split("/documents/", 1)[1])
        out.sort(key=lambda x: x.get("at") or 0)
        # offene Artikel der gemeinsamen Einkaufsliste (für den Picnic-Einkauf)
        liste = []
        res = fb("GET", f"households/{hid}/shopping?pageSize=300") or {}
        for d in res.get("documents", []):
            f = {k: fb_plain(v) for k, v in d.get("fields", {}).items()}
            if f.get("done"):
                continue
            liste.append({"id": d["name"].rsplit("/", 1)[-1], "name": str(f.get("name") or "")[:120],
                          "menge": str(f.get("qty") or "")[:40]})
        return {"aenderungen": out, "einkaufsliste": liste}
    try:
        return await anyio.to_thread.run_sync(run)
    except HaushaltFehler as e:
        return {"fehler": str(e)}


# ------------------------------------------------------------------ Anmeldeseite
SEITE = """<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Picnic-Connector</title>
<style>
:root{{--bg:#F3F6F3;--fg:#17201B;--muted:#5A6760;--line:#D3DCD5;--accent:#1E6A48;--bad:#B23F2B}}
@media (prefers-color-scheme:dark){{:root{{--bg:#0E1411;--fg:#E4EBE6;--muted:#98A69E;--line:#29352F;--accent:#62C08F;--bad:#E57A63}}}}
body{{margin:0;font:16px/1.5 system-ui,-apple-system,sans-serif;background:var(--bg);color:var(--fg);display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}}
form{{max-width:360px;width:100%;display:grid;gap:12px}}h1{{font-size:22px;margin:0}}p{{margin:0;color:var(--muted)}}
input{{font:inherit;padding:10px;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--fg)}}
button{{font:inherit;font-weight:600;padding:10px;border:0;border-radius:8px;background:var(--accent);color:var(--bg);cursor:pointer}}
.err{{color:var(--bad)}}
</style></head><body><form method="post" action="/anmelden">
<h1>Picnic-Connector</h1>
<p><b>{ziel}</b> möchte deinen Picnic-Warenkorb verwalten (suchen, hinzufügen, entfernen – nicht bestellen).</p>
{fehler}<input type="hidden" name="vorgang" value="{vorgang}">
<input type="password" name="passwort" placeholder="Connector-Passwort" autocomplete="current-password" required autofocus>
<button type="submit">Zugriff erlauben</button></form></body></html>"""


def login_page(vorgang: str, data: dict[str, Any], fehler: str = "") -> HTMLResponse:
    ziel = urlparse(data["redirect_uri"]).hostname or "Unbekannt"
    return HTMLResponse(SEITE.format(
        ziel=html.escape(ziel), vorgang=html.escape(vorgang),
        fehler=f'<p class="err">{html.escape(fehler)}</p>' if fehler else "",
    ), headers={"Cache-Control": "no-store", "X-Frame-Options": "DENY"})


@server.custom_route("/anmelden", methods=["GET", "POST"])
async def anmelden(request: Request) -> Response:
    if request.method == "GET":
        vorgang = request.query_params.get("vorgang", "")
    else:
        form = await request.form()
        vorgang = str(form.get("vorgang", ""))
    data = unsign(vorgang, "login")
    if not data:
        return HTMLResponse("<p>Dieser Anmeldelink ist abgelaufen. Bitte in Claude erneut verbinden.</p>", status_code=400)
    if request.method == "GET":
        return login_page(vorgang, data)

    now = time.time()
    _login_failures[:] = [t for t in _login_failures if t > now - 900]
    if len(_login_failures) >= 10:
        return login_page(vorgang, data, "Zu viele Fehlversuche. Bitte in 15 Minuten nochmal versuchen.")
    passwort = str(form.get("passwort", ""))
    if not hmac.compare_digest(passwort.encode(), PASSWORT.encode()):
        _login_failures.append(now)
        await anyio.sleep(1.5)
        return login_page(vorgang, data, "Das Passwort stimmt nicht.")

    code = sign({
        "typ": "code", "exp": int(now) + CODE_TTL, "client_id": data["client_id"],
        "redirect_uri": data["redirect_uri"], "explicit": data["explicit"], "challenge": data["challenge"],
        "scopes": data["scopes"], "resource": data.get("resource"), "n": secrets.token_hex(4),
    })
    return RedirectResponse(construct_redirect_uri(data["redirect_uri"], code=code, state=data.get("state")), status_code=302)


@server.custom_route("/", methods=["GET"])
async def start(request: Request) -> Response:
    return JSONResponse({"dienst": "Picnic-Connector der Wochenküche", "mcp": f"{PUBLIC_URL}{MCP_PATH}",
                         "picnic_token_gesetzt": bool(PICNIC_TOKEN)})


app = server.streamable_http_app(streamable_http_path=MCP_PATH, stateless_http=True, json_response=True, host="0.0.0.0")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", "8000")), proxy_headers=True, forwarded_allow_ips="*")
