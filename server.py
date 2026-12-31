import argparse
import webbrowser
from vocaflow.app import create_server


def main():
    parser = argparse.ArgumentParser(description="VocaFlow speaking practice")
    parser.add_argument("--open", action="store_true", help="Open the app in a browser")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    with create_server(args.port) as server:
        url = f"http://127.0.0.1:{server.server_port}"
        print(f"VocaFlow is ready at {url} (Ctrl+C to stop)", flush=True)
        if args.open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
