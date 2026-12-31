"""HTTP transport shared by model and speech providers."""
import ipaddress
import os
import re
from functools import lru_cache
import ssl
from urllib import request, error, parse


def local(host):
    host = host.lower().rstrip(".")
    if host == "localhost" or host.endswith((".localhost", ".local")):
        return True
    try:
        ip = ipaddress.ip_address(host)
        return ip.is_private or ip.is_loopback or ip.is_link_local
    except ValueError:
        return False


def system_proxy(scheme):
    if os.name != "nt":
        return ""
    import winreg
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                            r"Software\Microsoft\Windows\CurrentVersion\Internet Settings") as key:
            if winreg.QueryValueEx(key, "ProxyEnable")[0]:
                value = winreg.QueryValueEx(key, "ProxyServer")[0]
                if "=" in value:
                    return dict(x.split("=", 1) for x in value.split(";") if "=" in x).get(scheme, "")
                return value
    except OSError:
        pass
    return ""


def proxy_for(url, settings):
    dest = parse.urlsplit(url)
    mode = settings.get("proxy", "auto")
    if mode == "direct" or local(dest.hostname):
        return ""
    if mode == "custom":
        proxy = settings.get("proxyUrl", "")
        if not proxy:
            raise ValueError("Enter an HTTP proxy URL.")
    else:
        env = request.getproxies_environment()
        if request.proxy_bypass_environment(dest.hostname, env):
            return ""
        proxy = env.get(dest.scheme) or env.get("http") or system_proxy(dest.scheme)
    return ("http://" + proxy if proxy and "://" not in proxy else proxy) or ""


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None  # Never forward provider credentials to a redirect target.


def validate(p):
    u = parse.urlsplit(p["base_url"])
    if u.scheme not in ("https", "http") or not u.hostname or u.username is not None or u.query or u.fragment:
        raise ValueError("Use an HTTP(S) base URL without credentials, query or fragment.")
    if not isinstance(p["headers"], dict):
        raise ValueError("Headers must be a JSON object.")
    for name, value in p["headers"].items():
        if (not re.fullmatch(r"[a-zA-Z0-9_-]+", name) or
                name.lower() in ("host", "content-length", "transfer-encoding", "connection", "proxy-authorization")
                or not isinstance(value, str) or "\r" in value or "\n" in value):
            raise ValueError("Invalid custom header.")
    if "\n" in p["key"] or "\r" in p["key"]:
        raise ValueError("Invalid API key.")


@lru_cache(maxsize=1)
def tls_context():
    return ssl.create_default_context()


def fetch(p, settings, path, body=None, headers=None, timeout=60):
    validate(p)
    url = p["base_url"].rstrip("/") + path
    proxy = proxy_for(url, settings)
    req = request.Request(url, data=body, headers={**(headers or {}), **p["headers"]})
    # Explicitly set the proxy so urllib cannot consult WinINET for direct requests.
    if proxy:
        u = parse.urlsplit(proxy)
        if u.scheme != "http" or not u.hostname:
            raise ValueError("Use an HTTP proxy, for example http://proxy.example:8080.")
        if u.username:
            import base64
            token = parse.unquote(u.netloc.rsplit("@", 1)[0]).encode()
            req.add_header("Proxy-Authorization", "Basic " + base64.b64encode(token).decode())
        req.set_proxy(u.netloc.rsplit("@", 1)[-1], "http")
    handlers = [request.ProxyHandler({}), NoRedirect()]
    if url.startswith("https:"):
        handlers.append(request.HTTPSHandler(context=tls_context()))
    opener = request.build_opener(*handlers)
    try:
        return opener.open(req, timeout=timeout)
    except error.HTTPError as exc:
        exc.close()
        hint = {400: "Check model ID and protocol.", 401: "Check your API key.",
                403: "Check credentials and model permissions.", 404: "Check base URL and model ID.",
                429: "Check quota or try again later."}.get(exc.code, "Check provider and endpoint.")
        raise ValueError(f"Provider HTTP {exc.code}. {hint}") from None
    except (OSError, error.URLError):
        raise ValueError("Cannot reach provider. Check server, TLS, URL, proxy or timeout.") from None
