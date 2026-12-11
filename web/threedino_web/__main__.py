"""Kommandozeile von 3Dino Web. Aus dem Ordner `web/` aufrufen:

  python -m threedino_web serve [--host 0.0.0.0] [--port 8792] [--reload]
  python -m threedino_web user add NAME [--name "Anzeigename"] [--admin] [--email ...]
  python -m threedino_web user list
  python -m threedino_web user role NAME admin|member
  python -m threedino_web user deactivate NAME | activate NAME
  python -m threedino_web user password NAME          (braucht deine Implementierung in auth.py)
  python -m threedino_web wishlist import NAME DATEI.json [--replace]
  python -m threedino_web wishlist export NAME [DATEI.json]
  python -m threedino_web prices check [--user NAME]
  python -m threedino_web db migrate
"""
from __future__ import annotations

import argparse
import datetime
import getpass
import json
import sys
from pathlib import Path

from . import auth, users, wishlist
from .config import load_settings
from .db import connect, init_db, migrate


def _user(db, name):
    u = users.get_by_username(db, name)
    if not u:
        sys.exit(f"Benutzer „{name}“ gibt es nicht. Vorhandene: python -m threedino_web user list")
    return u


def main(argv=None):
    p = argparse.ArgumentParser(prog="python -m threedino_web", description="3Dino Web – Gruppen-Webseite")
    sub = p.add_subparsers(dest="cmd", required=True)

    sp = sub.add_parser("serve", help="Webserver starten")
    sp.add_argument("--host")
    sp.add_argument("--port", type=int)
    sp.add_argument("--reload", action="store_true", help="bei Codeänderungen neu starten (zum Entwickeln)")

    up = sub.add_parser("user", help="Benutzer verwalten").add_subparsers(dest="action", required=True)
    a = up.add_parser("add")
    a.add_argument("username")
    a.add_argument("--name", help="Anzeigename")
    a.add_argument("--email")
    a.add_argument("--admin", action="store_true")
    up.add_parser("list")
    r = up.add_parser("role")
    r.add_argument("username")
    r.add_argument("role", choices=users.ROLES)
    for n in ("activate", "deactivate", "password"):
        up.add_parser(n).add_argument("username")

    wp = sub.add_parser("wishlist", help="Wunschliste importieren/exportieren").add_subparsers(dest="action", required=True)
    i = wp.add_parser("import")
    i.add_argument("username")
    i.add_argument("file", type=Path)
    i.add_argument("--replace", action="store_true", help="bisherige Liste vorher leeren")
    e = wp.add_parser("export")
    e.add_argument("username")
    e.add_argument("file", type=Path, nargs="?")

    pp = sub.add_parser("prices", help="Preise prüfen").add_subparsers(dest="action", required=True)
    c = pp.add_parser("check")
    c.add_argument("--user", help="nur die Liste dieses Benutzers")

    sub.add_parser("db", help="Datenbank").add_subparsers(dest="action", required=True).add_parser("migrate")

    args = p.parse_args(argv)
    s = load_settings()

    if args.cmd == "serve":
        import uvicorn
        host, port = args.host or s.host, args.port or s.port
        print(f"3Dino Web läuft auf http://{'localhost' if host in ('127.0.0.1', '0.0.0.0') else host}:{port}/  "
              f"(Daten: {s.data_dir})")
        if args.reload:
            uvicorn.run("threedino_web.app:create_app", factory=True, host=host, port=port, reload=True)
        else:
            from .app import create_app
            uvicorn.run(create_app(s), host=host, port=port, workers=1, proxy_headers=True)
        return

    init_db(s.db_path)
    db = connect(s.db_path)
    try:
        if args.cmd == "db":
            print("Datenbank-Version:", migrate(db))
        elif args.cmd == "user":
            if args.action == "add":
                u = users.create(db, args.username, args.name, "admin" if args.admin else "member", args.email)
                print(f"Angelegt: {u.username} ({u.display_name}, {u.role})")
            elif args.action == "list":
                for u in users.list_users(db, include_inactive=True):
                    print(f"{u.id:>4}  {u.username:<20} {u.display_name:<24} {u.role:<7} {'aktiv' if u.is_active else 'inaktiv'}")
            elif args.action == "role":
                u = users.update(db, _user(db, args.username), {"role": args.role}, by=_admin_cli())
                print(f"{u.username} ist jetzt {u.role}")
            elif args.action in ("activate", "deactivate"):
                u = users.update(db, _user(db, args.username), {"is_active": args.action == "activate"}, by=_admin_cli())
                print(f"{u.username} ist jetzt {'aktiv' if u.is_active else 'deaktiviert'}")
            elif args.action == "password":
                u = _user(db, args.username)
                pw = getpass.getpass(f"Neues Passwort für {u.username}: ")
                if pw != getpass.getpass("Noch einmal: "):
                    sys.exit("Die Passwörter stimmen nicht überein.")
                try:
                    auth.set_password(db, u, pw)
                except auth.NotImplementedYet as ex:
                    sys.exit(f"{ex}\nAnleitung: docs/05-benutzer-und-auth.md")
                print("Passwort gesetzt.")
        elif args.cmd == "wishlist":
            u = _user(db, args.username)
            if args.action == "import":
                res = wishlist.import_items(db, u.id, json.loads(args.file.read_text(encoding="utf-8")), args.replace)
                print(f"Neu: {res['added']}, aktualisiert: {res['updated']}, Fehler: {len(res['errors'])}")
                for err in res["errors"]:
                    print("  ", err)
            else:
                text = wishlist.dumps(wishlist.export_items(db, u.id))
                out = args.file or Path(f"wunschliste-{u.username}-{datetime.date.today()}.json")
                out.write_text(text, encoding="utf-8")
                print("Gespeichert:", out)
        elif args.cmd == "prices":
            from .prices import checker
            uid = _user(db, args.user).id if args.user else None
            run = checker.run_check(s.db_path, s, trigger="user" if uid else "cli", user_id=uid)
            print("\n".join(run["log"]))
            print(f"\nGeprüft: {run['checked']}, geändert: {run['changed']}, übersprungen: {run['skipped']}, "
                  f"Fehler: {run['errors']}")
    except (users.UserError, wishlist.WishError) as ex:
        sys.exit(f"Fehler: {ex}")
    finally:
        db.close()


def _admin_cli():
    """Wer an der Kommandozeile arbeitet, hat Zugriff auf den Server und darf alles."""
    return users.User(id=0, username="cli", display_name="Kommandozeile", email=None, role="admin",
                      is_active=True, created_at=0, last_login_at=None)


if __name__ == "__main__":
    main()
