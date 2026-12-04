"""Persistent Nemotron demo worker. JSON-lines IPC; no audio or identity logging."""
import base64
import contextlib
import copy
import json
import os
from pathlib import Path
import sys
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import numpy as np
from helbling_auth import NemotronDiarizer, SpeakerTurns


class IdentityIndex:
    """The only speaker -> guest/name index; process-local, never persisted."""
    def __init__(self):
        self.rows = np.zeros(8, dtype=[('channel', 'i4'), ('speaker_id', 'U32'), ('seen', '?'), ('guest_id', 'U64'),
                                     ('name', 'U200'), ('authenticated', '?')])
        self.rows['channel'] = np.arange(8)

    def register(self, channel):
        if not 0 <= channel < 8:
            raise ValueError('Invalid speaker channel')
        if not self.rows[channel]['seen']:
            self.rows[channel]['speaker_id'] = uuid4().hex
            self.rows[channel]['seen'] = True
        return self.lookup(channel)

    def bind(self, channel, guest_id, name):
        if not 0 <= channel < 8 or not guest_id or not name:
            raise ValueError('Invalid identity binding')
        self.register(channel)
        self.rows[channel]['guest_id'] = guest_id
        self.rows[channel]['name'] = name
        self.rows[channel]['authenticated'] = True

    def clear(self, channel):
        self.rows[channel]['guest_id'] = ''
        self.rows[channel]['name'] = ''
        self.rows[channel]['authenticated'] = False

    def lookup(self, channel):
        row = self.rows[channel]
        return {'speakerId': str(row['speaker_id']), 'seen': bool(row['seen']), 'guestId': str(row['guest_id']), 'name': str(row['name']),
                'authenticated': bool(row['authenticated'])}


class TrackingTurns(SpeakerTurns):
    def __init__(self):
        super().__init__()
        self.counts = np.zeros(8, dtype=np.int64)
        self.overlap_frames = 0
        self.latest_channel = None
        self.confidence_sum = np.zeros(8)
        self.margin_sum = np.zeros(8)

    def push(self, activity, frame):
        active = np.flatnonzero(np.asarray(activity) >= 0.5)
        if len(active) > 1:
            self.overlap_frames += 1
            self.latest_channel = None
        elif len(active) == 1:
            channel = int(active[0])
            scores = np.asarray(activity)
            self.confidence_sum[channel] += float(scores[channel])
            self.margin_sum[channel] += float(scores[channel] - np.max(np.delete(scores, channel)))
            self.counts[active[0]] += 1
            self.latest_channel = int(active[0])
        return super().push(activity, frame)

    def result(self):
        channels = np.flatnonzero(self.counts >= 8)
        if self.overlap_frames >= 3 or len(channels) > 1:
            return {'status': 'overlap'}
        if len(channels) != 1 or self.counts[channels[0]] < 20:
            return {'status': 'uncertain'}
        channel = int(channels[0])
        confidence = self.confidence_sum[channel] / self.counts[channel]
        margin = self.margin_sum[channel] / self.counts[channel]
        if confidence < 0.80 or margin < 0.35:
            return {'status': 'uncertain'}
        return {'status': 'accepted', 'channel': channel}


class Runtime:
    def __init__(self, template):
        self.template = template
        self.streams = {}

    def stream(self, key):
        if key not in self.streams:
            if len(self.streams) >= 4:
                raise ValueError('Too many live sessions')
            model = copy.copy(self.template)  # Weights shared, caches isolated.
            model.buffer = np.empty(0, dtype=np.float32)
            model.base = model.mel_index = model.frame_index = 0
            model.first, model.cache = True, None
            model.turns = TrackingTurns()
            self.streams[key] = (model, IdentityIndex())
        return self.streams[key]

    def handle(self, request):
        key, op = request['stream'], request['op']
        if op == 'reset':
            self.streams.pop(key, None)
            return {}
        model, identities = self.stream(key)
        if op == 'begin':
            model.turns = TrackingTurns()
            return {}
        if op == 'audio':
            data = base64.b64decode(request['audio'], validate=True)
            if not data or len(data) > 32000 or len(data) % 2:
                raise ValueError('Invalid PCM frame')
            samples = np.frombuffer(data, dtype='<i2').astype(np.float32) / 32768.
            list(model.feed(samples))
            channel = model.turns.latest_channel
            return {'channel': channel if channel is not None and model.turns.counts[channel] >= 20 and model.turns.confidence_sum[channel] / model.turns.counts[channel] >= .80 and model.turns.margin_sum[channel] / model.turns.counts[channel] >= .35 else None}
        if op in ('finish', 'cancel'):
            # Flush streaming lookahead into the existing cache, not a new model.
            # Two seconds cover low-latency chunk lookahead and end-of-turn silence.
            list(model.feed(np.zeros(32000, dtype=np.float32)))
            result = model.turns.result() if op == 'finish' else {}
            model.turns = TrackingTurns()
            if result.get('status') == 'accepted':
                result['identity'] = identities.register(result['channel'])
            return result
        if op == 'label':
            identities.register(request['channel'])
            identities.rows[request['channel']]['name'] = request['name'][:200]
            return {}
        if op == 'bind':
            identities.bind(request['channel'], request['guestId'], request['name'])
            return {}
        if op == 'unbind':
            identities.clear(request['channel'])
            return {}
        raise ValueError('Unknown operation')


def main():
    # Keep library progress output off the JSON-lines protocol.
    with contextlib.redirect_stdout(sys.stderr):
        template = NemotronDiarizer(os.getenv('NEMOTRON_DEVICE', 'auto'))
        template.torch.set_num_threads(int(os.getenv('NEMOTRON_THREADS', '4')))
    runtime = Runtime(template)
    print(json.dumps({'type': 'ready'}), flush=True)
    for line in sys.stdin:
        request = None
        try:
            request = json.loads(line)
            with contextlib.redirect_stdout(sys.stderr):
                result = runtime.handle(request)
            response = {'id': request['id'], 'result': result}
        except Exception as exc:
            # Do not leak recordings or guest data in exceptions.
            response = {'id': request.get('id') if isinstance(request, dict) else None,
                        'error': 'Nemotron processing failed: ' + type(exc).__name__}
        print(json.dumps(response), flush=True)


if __name__ == '__main__':
    main()
