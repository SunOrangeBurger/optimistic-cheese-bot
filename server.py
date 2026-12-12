#!/usr/bin/env python3
"""Local web UI for watching the bundled chess bot play Stockfish."""

from __future__ import annotations

import json
import os
import shutil
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import chess
import chess.engine

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
NODE = shutil.which("node") or shutil.which("nodejs")


class Match:
    def __init__(self):
        self.lock = threading.RLock()
        self.worker: threading.Thread | None = None
        self.stop_event = threading.Event()
        self.reset()

    def reset(self):
        self.board = chess.Board()
        self.status = "ready"
        self.result = None
        self.message = "Ready when you are"
        self.last_move = None
        self.history = []
        self.started_at = None
        self.turn_started = None
        self.turn_time = 0
        self.bot_time = 1.0
        self.stockfish_time = 1.0
        self.stockfish_elo = 3190
        self.bot_color = "white"
        self.stockfish_path = None
        self.error = None
        self.eval_cp = None
        self.eval_mate = None

    def snapshot(self):
        with self.lock:
            board = self.board
            legal = [m.uci() for m in board.legal_moves] if self.status == "ready" else []
            values = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9}
            white_pieces = list(board.pieces(chess.PAWN, chess.WHITE)) + list(board.pieces(chess.KNIGHT, chess.WHITE)) + list(board.pieces(chess.BISHOP, chess.WHITE)) + list(board.pieces(chess.ROOK, chess.WHITE)) + list(board.pieces(chess.QUEEN, chess.WHITE)) + list(board.pieces(chess.KING, chess.WHITE))
            black_pieces = list(board.pieces(chess.PAWN, chess.BLACK)) + list(board.pieces(chess.KNIGHT, chess.BLACK)) + list(board.pieces(chess.BISHOP, chess.BLACK)) + list(board.pieces(chess.ROOK, chess.BLACK)) + list(board.pieces(chess.QUEEN, chess.BLACK)) + list(board.pieces(chess.KING, chess.BLACK))
            white_material = sum(values.get(board.piece_at(sq).piece_type, 0) for sq in white_pieces)
            black_material = sum(values.get(board.piece_at(sq).piece_type, 0) for sq in black_pieces)
            return {
                "status": self.status, "message": self.message, "result": self.result,
                "fen": board.fen(), "turn": "white" if board.turn else "black",
                "board": [[board.piece_at(chess.square(f, r)).symbol() if board.piece_at(chess.square(f, r)) else None
                           for f in range(8)] for r in range(7, -1, -1)],
                "lastMove": self.last_move, "history": list(self.history), "legalMoves": legal,
                "check": board.is_check(), "botColor": self.bot_color,
                "botTime": self.bot_time, "stockfishTime": self.stockfish_time,
                "stockfishElo": self.stockfish_elo, "error": self.error,
                "elapsed": round(time.monotonic() - self.started_at, 1) if self.started_at else 0,
                "moveTime": round(self.turn_time, 2),
                "evalCp": self.eval_cp, "evalMate": self.eval_mate,
                "whitePieceCount": len(white_pieces), "blackPieceCount": len(black_pieces),
                "whiteMaterial": white_material, "blackMaterial": black_material,
                "materialDiff": white_material - black_material,
            }

    def start(self, cfg):
        with self.lock:
            if self.status == "playing":
                raise ValueError("A game is already running")
            if self.worker and self.worker.is_alive():
                raise ValueError("The previous engine turn is still shutting down. Try again in a moment.")
            if not NODE:
                raise ValueError("Node.js is required; install it and restart the app")
            sf = find_stockfish(cfg.get("stockfishPath", "").strip())
            if not sf:
                raise ValueError("Stockfish was not found. Set its path in the setup panel.")
            bot_time = bounded(cfg.get("botTime"), 1.0, 0.05, 30)
            sf_time = bounded(cfg.get("stockfishTime"), 1.0, 0.05, 30)
            elo = int(bounded(cfg.get("stockfishElo"), 3190, 1320, 3190))
            color = cfg.get("botColor", "white")
            if color not in ("white", "black"):
                raise ValueError("Choose a side for the bot")
            self.reset()
            self.bot_time, self.stockfish_time, self.stockfish_elo = bot_time, sf_time, elo
            self.bot_color, self.stockfish_path = color, sf
            self.status, self.message = "playing", "Game started"
            self.started_at = time.monotonic()
            self.stop_event.clear()
            self.worker = threading.Thread(target=self.play, daemon=True)
            self.worker.start()

    def play(self):
        sf_engine = bot_engine = None
        try:
            sf_engine = chess.engine.SimpleEngine.popen_uci(self.stockfish_path)
            options = sf_engine.options
            config = {}
            if "Threads" in options:
                config["Threads"] = 1
            if "Hash" in options:
                config["Hash"] = 128
            if "UCI_LimitStrength" in options and "UCI_Elo" in options:
                low = options["UCI_Elo"].min or 1320
                if self.stockfish_elo < (options["UCI_Elo"].max or 3190):
                    config.update(UCI_LimitStrength=True, UCI_Elo=max(low, self.stockfish_elo))
            if config:
                sf_engine.configure(config)
            bot_engine = chess.engine.SimpleEngine.popen_uci([NODE, str(ROOT / "bot_engine.js")])
            while not self.stop_event.is_set():
                with self.lock:
                    if self.board.is_game_over(claim_draw=True):
                        self.finish()
                        break
                    is_bot = (self.board.turn == chess.WHITE) == (self.bot_color == "white")
                    board_copy = self.board.copy()
                    self.message = "Bot is thinking…" if is_bot else "Stockfish is thinking…"
                    self.turn_started = time.monotonic()
                engine = bot_engine if is_bot else sf_engine
                limit = self.bot_time if is_bot else self.stockfish_time
                t0 = time.monotonic()
                outcome = engine.play(board_copy, chess.engine.Limit(time=limit), info=chess.engine.INFO_ALL)
                elapsed = time.monotonic() - t0
                with self.lock:
                    if self.stop_event.is_set():
                        break
                    san = self.board.san(outcome.move)
                    color = "white" if self.board.turn else "black"
                    self.board.push(outcome.move)
                    self.last_move = {"from": chess.square_name(outcome.move.from_square), "to": chess.square_name(outcome.move.to_square)}
                    self.history.append({"san": san, "uci": outcome.move.uci(), "color": color,
                                         "engine": "Bot" if is_bot else "Stockfish", "seconds": round(elapsed, 2)})
                    self.turn_time = elapsed
                    self.eval_cp = self.eval_mate = None
                    self.message = f"{('Bot' if is_bot else 'Stockfish')} played {san}"
                    if self.board.is_game_over(claim_draw=True):
                        self.finish()
                        break
                    position_after_move = self.board.copy()
                # Score the position on the board after the move, rather than
                # displaying the engine's score for the position before it.
                eval_info = sf_engine.analyse(position_after_move, chess.engine.Limit(time=0.08))
                score = eval_info.get("score")
                if score is not None:
                    white_score = score.white()
                    mate = white_score.mate()
                    with self.lock:
                        self.eval_mate = mate
                        self.eval_cp = white_score.score() if mate is None else None
                time.sleep(0.65)
        except Exception as exc:
            with self.lock:
                self.status, self.error, self.message = "error", str(exc), "Engine error"
        finally:
            for engine in (bot_engine, sf_engine):
                if engine:
                    try:
                        engine.quit()
                    except Exception:
                        pass

    def finish(self):
        outcome = self.board.outcome(claim_draw=True)
        self.status = "finished"
        self.result = self.board.result(claim_draw=True)
        if outcome and outcome.winner is not None:
            self.message = f"{'White' if outcome.winner else 'Black'} wins · {outcome.termination.name.replace('_', ' ').title()}"
        else:
            self.message = f"Draw · {outcome.termination.name.replace('_', ' ').title() if outcome else 'Game over'}"

    def stop(self):
        self.stop_event.set()
        with self.lock:
            if self.status == "playing":
                self.status, self.message = "stopped", "Game stopped"


def bounded(value, default, low, high):
    try:
        n = float(value)
        if not (low <= n <= high):
            raise ValueError
        return n
    except (TypeError, ValueError):
        raise ValueError(f"Value must be between {low:g} and {high:g}")


def find_stockfish(explicit):
    candidates = [explicit, os.environ.get("STOCKFISH_PATH"), shutil.which("stockfish"),
                  "/usr/games/stockfish", "/usr/local/bin/stockfish", "/opt/homebrew/bin/stockfish"]
    return next((p for p in candidates if p and (os.path.isfile(p) or shutil.which(p))), None)


match = Match()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC), **kwargs)

    def log_message(self, fmt, *args):
        print(f"[web] {args[0]}")

    def do_GET(self):
        if urlparse(self.path).path == "/api/state":
            return self.json(200, match.snapshot())
        if urlparse(self.path).path == "/":
            self.path = "/index.html"
        return super().do_GET()

    def do_POST(self):
        route = urlparse(self.path).path
        try:
            if route == "/api/start":
                size = int(self.headers.get("Content-Length", 0))
                cfg = json.loads(self.rfile.read(size) or b"{}")
                match.start(cfg)
                return self.json(200, match.snapshot())
            if route == "/api/stop":
                match.stop()
                return self.json(200, match.snapshot())
            if route == "/api/new":
                match.stop()
                with match.lock:
                    if match.worker and match.worker.is_alive():
                        return self.json(409, {"error": "The engine is still finishing its current move. Try New game again in a moment."})
                    match.reset()
                return self.json(200, match.snapshot())
            self.json(404, {"error": "Not found"})
        except (ValueError, json.JSONDecodeError) as exc:
            self.json(400, {"error": str(exc)})

    def json(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", 8765), Handler)
    print("Knightwatch is ready at http://127.0.0.1:8765")
    print(f"Node.js: {NODE or 'not found'} · Stockfish: {find_stockfish('') or 'set path in the app'}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        match.stop()
        server.server_close()
