import contextlib
import io
import unittest
import numpy as np
from nemotron_worker import IdentityIndex, TrackingTurns, Runtime


class IdentityTests(unittest.TestCase):
    def test_new_booking_voice_is_registered_before_name_binding(self):
        index = IdentityIndex()
        self.assertFalse(index.lookup(0)['seen'])
        first = index.register(0)
        self.assertTrue(first['seen'])
        self.assertTrue(first['speakerId'])
        self.assertEqual(first['name'], '')
        self.assertFalse(first['authenticated'])
        self.assertEqual(index.register(0)['speakerId'], first['speakerId'])
        self.assertNotEqual(index.register(1)['speakerId'], first['speakerId'])
        index.bind(0, 'guest-1', 'New Guest')
        self.assertEqual(index.lookup(0)['speakerId'], first['speakerId'])
        self.assertEqual(index.lookup(0)['name'], 'New Guest')
        self.assertTrue(index.lookup(0)['authenticated'])
        self.assertFalse(IdentityIndex().lookup(0)['seen'])

    def test_numpy_mapping_and_reset(self):
        index = IdentityIndex()
        self.assertIsInstance(index.rows, np.ndarray)
        index.bind(0, 'demo-a', 'Alice Demo')
        index.bind(1, 'demo-b', 'Bob Demo')
        self.assertEqual(index.lookup(0)['name'], 'Alice Demo')
        self.assertEqual(index.lookup(1)['guestId'], 'demo-b')
        self.assertFalse(index.lookup(2)['authenticated'])
        index.clear(0)
        self.assertFalse(index.lookup(0)['authenticated'])
        self.assertTrue(index.lookup(1)['authenticated'])
        self.assertFalse(IdentityIndex().lookup(1)['authenticated'])

    def turn(self, channels):
        tracker = TrackingTurns()
        with contextlib.redirect_stdout(io.StringIO()):
            for active, count in channels:
                activity = np.zeros(8)
                activity[active] = .9
                for _ in range(count):
                    tracker.push(activity, np.zeros(160, dtype=np.float32))
        return tracker.result()

    def test_uncertain_nemotron_scores_do_not_authenticate(self):
        tracker = TrackingTurns()
        with contextlib.redirect_stdout(io.StringIO()):
            for _ in range(40): tracker.push(np.array([.60, .40, 0, 0, 0, 0, 0, 0]), np.ones(160, dtype=np.float32) * .1)
        self.assertEqual(tracker.result()['status'], 'uncertain')

    def test_exclusive_speakers_and_overlap(self):
        self.assertEqual(self.turn([([0], 30)])['channel'], 0)
        self.assertEqual(self.turn([([1], 30)])['channel'], 1)
        self.assertEqual(self.turn([([2], 30)])['channel'], 2)
        self.assertEqual(self.turn([([0, 1], 10)])['status'], 'overlap')
        self.assertEqual(self.turn([([0], 30), ([1], 30)])['status'], 'overlap')
        self.assertEqual(self.turn([([], 30)])['status'], 'uncertain')
        self.assertEqual(self.turn([([0], 3)])['status'], 'uncertain')

    def test_runtime_caches_are_separate_and_bindings_are_backend_only(self):
        class Model:
            pass
        runtime = Runtime(Model())
        a, index_a = runtime.stream('one')
        b, index_b = runtime.stream('two')
        index_a.bind(0, 'a', 'Alice')
        self.assertFalse(index_b.lookup(0)['authenticated'])
        a.cache = 'retained'
        runtime.handle({'stream': 'one', 'op': 'begin'})
        self.assertEqual(a.cache, 'retained')
        runtime.handle({'stream': 'one', 'op': 'reset'})
        self.assertFalse(runtime.stream('one')[1].lookup(0)['authenticated'])
        self.assertIsNot(a, b)


if __name__ == '__main__':
    unittest.main()
