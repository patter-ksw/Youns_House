import http.server
import socketserver
import json
import os
from pathlib import Path

PORT = int(os.getenv("PORT", "8000"))
HERE = Path(__file__).parent


def load_env_file(env_path: Path):
    config = {}
    if not env_path.exists():
        return config
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        config[k.strip()] = v.strip()
    return config


class YounsHouseHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
    }

    def do_GET(self):
        path_only = self.path.split("?", 1)[0]
        if path_only in ("/config", "/api/config"):
            env_config = load_env_file(HERE / ".env.local")
            url = env_config.get("SUPABASE_URL") or os.getenv("SUPABASE_URL", "")
            key = env_config.get("SUPABASE_KEY") or os.getenv("SUPABASE_KEY", "")

            response_data = {
                "SUPABASE_URL": url,
                "SUPABASE_KEY": key,
            }
            payload = json.dumps(response_data).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(payload)
        else:
            super().do_GET()


if __name__ == "__main__":
    os.chdir(str(HERE))
    socketserver.TCPServer.allow_reuse_address = True

    with socketserver.TCPServer(("", PORT), YounsHouseHandler) as httpd:
        print(f"Youns House 서버가 http://localhost:{PORT} 에서 실행 중입니다.")
        print("종료하려면 Ctrl+C를 누르세요.")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n서버를 종료합니다.")
