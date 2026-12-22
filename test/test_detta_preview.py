from concurrent.futures import ThreadPoolExecutor
import socket
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'audio'))
import detta_preview
from stt import LocalWhisper


class TestPreview(unittest.TestCase):
    def test_loading_and_worker_exit(self):
        with patch.object(detta_preview.sys, 'platform', 'test'):
            client = detta_preview.DettaPreview(lambda _: None)
        client.sock, worker = socket.socketpair()
        client.sock.settimeout(1)
        worker.settimeout(1)
        self.addCleanup(client.close)
        audio = np.zeros(2048, dtype=np.float32)
        with worker:
            self.assertIsNone(client.transcribe(audio, []))
            detta_preview.send(worker, b'ready')
            with ThreadPoolExecutor(max_workers=1) as pool:
                reply = pool.submit(client.transcribe, audio, ['term'])
                self.assertEqual(detta_preview.receive(worker), b'["term"]')
                self.assertEqual(detta_preview.receive(worker), audio.tobytes())
                detta_preview.send(worker, b'live text')
                self.assertEqual(reply.result(), 'live text')
        self.assertIsNone(client.transcribe(audio, []))
        self.assertIsNone(client.sock)

    def test_live_and_final_routes(self):
        with patch('faster_whisper.WhisperModel') as whisper, patch('detta_preview.DettaPreview') as preview:
            final, fallback = Mock(), Mock()
            whisper.side_effect = [final, fallback]
            final.transcribe.return_value = ([Mock(text='final')], None)
            fallback.transcribe.return_value = ([Mock(text='fallback')], None)
            preview.return_value.transcribe.side_effect = ['live', '', None]
            stt = LocalWhisper('phonon-2.5', 'small.en', log=lambda _: None)
            stt.set_hotwords([' term '])
            audio = np.zeros(2048, dtype=np.float32)
            self.assertEqual(stt.transcribe(audio, partial=True), 'live')
            preview.return_value.transcribe.assert_called_once_with(audio, ['term'])
            self.assertEqual(stt.transcribe(audio), 'final')
            self.assertEqual(stt.transcribe(audio, partial=True), '')
            self.assertEqual(stt.transcribe(audio, partial=True), 'final')
            self.assertEqual(final.transcribe.call_count, 2)
            fallback.transcribe.assert_not_called()
            stt.close()
            preview.return_value.close.assert_called_once()

    def test_fallback_priority_for_previews_and_final_transcripts(self):
        audio = np.zeros(2048, dtype=np.float32)
        for partial in (True, False):
            with self.subTest(partial=partial), patch('faster_whisper.WhisperModel') as whisper, \
                    patch('detta_preview.DettaPreview') as detta:
                small, tiny = Mock(), Mock()
                whisper.side_effect = [small, tiny]
                small.transcribe.side_effect = [([Mock(text='small')], None), RuntimeError()]
                tiny.transcribe.return_value = ([Mock(text='tiny')], None)
                detta.return_value.transcribe.side_effect = ['detta', None, None, None, 'back']
                stt = LocalWhisper('phonon-2.5', 'phonon-2.5', log=lambda _: None)
                self.assertEqual(stt.transcribe(audio, partial), 'detta')
                whisper.assert_not_called()
                self.assertEqual(stt.transcribe(audio, partial), 'small')
                self.assertEqual(stt.transcribe(audio, partial), 'tiny')
                self.assertEqual(stt.transcribe(audio, partial), 'tiny')
                self.assertEqual(stt.transcribe(audio, partial), 'back')
                self.assertEqual([c.args[0] for c in whisper.call_args_list], ['small.en', 'tiny.en'])
                self.assertTrue(all(c.kwargs['local_files_only'] for c in whisper.call_args_list))

    def test_missing_models(self):
        with patch('faster_whisper.WhisperModel') as whisper, patch('detta_preview.DettaPreview', side_effect=OSError):
            tiny = Mock()
            whisper.side_effect = [FileNotFoundError(), tiny]
            tiny.transcribe.return_value = ([Mock(text='tiny')], None)
            stt = LocalWhisper('phonon-2.5', 'phonon-2.5', log=lambda _: None)
            self.assertEqual(stt.transcribe(np.zeros(2048, dtype=np.float32)), 'tiny')
