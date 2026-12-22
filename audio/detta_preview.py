"""Optional, local-only Detta Core ML transcription. No recording or dictation UI."""
import json
from pathlib import Path
import select
import socket
import struct
import subprocess
import sys

import numpy as np

MODEL = "phonon-2.5"
ADAPTER = Path("/Applications/Detta.app/Contents/Resources/engine/local_stt/phonon2")


def send(sock, payload):
    sock.sendall(struct.pack("!I", len(payload)) + payload)


def read_bytes(sock, length):
    data = bytearray()
    while len(data) < length:
        chunk = sock.recv(length - len(data))
        if not chunk:
            raise EOFError
        data.extend(chunk)
    return bytes(data)


def receive(sock):
    length, = struct.unpack("!I", read_bytes(sock, 4))
    if length > 8 * 1024 * 1024:
        raise ValueError("Invalid preview packet")
    return read_bytes(sock, length)


def worker(sock):
    # Keep Detta's native libraries and Python imports out of the audio process.
    sys.path.insert(0, str(ADAPTER))
    from coreml_adapter import Phonon2CoreMLAdapter
    model = Phonon2CoreMLAdapter(model=MODEL)
    try:
        if model.speech_model != MODEL:
            raise RuntimeError("Unexpected speech model")
        model.warm()
        send(sock, b"ready")
        while True:
            terms = json.loads(receive(sock))
            audio = np.frombuffer(receive(sock), dtype=np.float32)
            result = model.generate(audio, hotwords=terms).text.strip()
            send(sock, result.encode("utf-8"))
    except EOFError:
        pass
    finally:
        model.close()


class DettaPreview:
    """Never wait for model compilation. None requests a Whisper fallback."""

    def __init__(self, log):
        self.log = log
        self.ready = False
        self.process = None
        self.sock = None
        if sys.platform != "darwin" or not (ADAPTER / "coreml_adapter.py").is_file():
            log("[stt] Detta unavailable, using Whisper")
            return
        try:
            self.sock, child = socket.socketpair()
            self.sock.settimeout(1.5)
            with child:
                self.process = subprocess.Popen(
                    [sys.executable, "-IB", str(Path(__file__).resolve()), str(child.fileno())],
                    pass_fds=(child.fileno(),), stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except OSError as exc:
            self._disable(exc)

    def transcribe(self, audio, terms):
        if self.sock is None:
            return None
        try:
            if not self.ready:
                if not select.select([self.sock], [], [], 0)[0]:
                    return None
                if receive(self.sock) != b"ready":
                    raise ValueError("Invalid preview response")
                self.ready = True
                self.log("[stt] Detta Phonon-2.5 ready")
            send(self.sock, json.dumps(terms).encode())
            send(self.sock, np.asarray(audio, dtype=np.float32).tobytes())
            return receive(self.sock).decode()
        except (OSError, EOFError, ValueError) as exc:
            self._disable(exc)
            return None

    def _disable(self, exc):
        self.log(f"[stt] Detta failed ({type(exc).__name__}), using Whisper")
        self.close()

    def close(self):
        if self.sock is not None:
            self.sock.close()
            self.sock = None
        if self.process is not None:
            if self.process.poll() is None:
                self.process.terminate()
            try:
                self.process.wait(timeout=0.2)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
            self.process = None
        self.ready = False


if __name__ == "__main__":
    with socket.socket(fileno=int(sys.argv[1])) as client:
        worker(client)
