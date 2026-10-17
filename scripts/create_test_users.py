#!/usr/bin/env python3
"""Crea los usuarios de supabase/test-users.json en el Supabase LOCAL.

    npx supabase start      (antes)
    python scripts/create_test_users.py

Rechaza cualquier URL que no sea localhost: no debe tocar el proyecto real.
La service_role local se lee de `npx supabase status -o json`.
"""
import json, subprocess, sys, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
st = json.loads(subprocess.run(["npx", "-y", "supabase@latest", "status", "-o", "json"],
                               cwd=ROOT, capture_output=True, text=True, shell=True).stdout)
api = st["API_URL"]
if not (api.startswith("http://127.0.0.1") or api.startswith("http://localhost")):
    sys.exit(f"Abortado: {api} no es local")
key = st["SERVICE_ROLE_KEY"]
for u in json.loads((ROOT / "supabase" / "test-users.json").read_text())["users"]:
    body = json.dumps({"email": u["email"], "password": u["password"], "email_confirm": True,
                       "user_metadata": {"username": u["username"]}}).encode()
    req = urllib.request.Request(api + "/auth/v1/admin/users", body, method="POST",
        headers={"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"})
    try:
        print(u["email"], "->", urllib.request.urlopen(req).status)
    except urllib.error.HTTPError as e:
        print(u["email"], "->", e.code, e.read().decode()[:120])
