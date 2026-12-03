"""Check the model identity and rules advertised by the running release."""
import json
import os
from urllib.request import urlopen


def main():
    with urlopen(f'http://127.0.0.1:{os.environ["PORT"]}/health', timeout=1) as response:
        health = json.load(response)
    if (health.get("status") != "ok"
            or health.get("modelHash") != os.environ["MODEL_SHA256"]
            or health.get("device") != os.environ["AZ_DEVICE"]
            or health.get("rulesVersions") != ["legacy", "crjm-2027"]):
        raise SystemExit("unexpected Atari Go health identity")


if __name__ == "__main__":
    main()
