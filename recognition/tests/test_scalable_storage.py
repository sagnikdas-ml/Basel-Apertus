import numpy as np
from fastapi.testclient import TestClient
from helbling_voice_api.voiceprint import VoiceprintStore, VoiceprintService
from helbling_voice_api.app import app
from helbling_voice_api.voiceprint_api import get_service

def basis(k):
    v=np.zeros(24,dtype=np.float32); v[k]=1.0; return v

def test_cohort_exact_matrix_match_and_invalidation(tmp_path):
    db=str(tmp_path/'profiles.sqlite3')
    store=VoiceprintStore(db)
    store.put('guest_1',[basis(1)]*3)
    store.put('guest_2',[basis(2)]*3)
    assert store.strongest_competitor(basis(2),'guest_1')[0]=='guest_2'
    assert store.index_info()['enrolled_guests']==2
    # update from another connection / instance: revision triggers refresh first cache
    other=VoiceprintStore(db)
    other.put('guest_3',[basis(3)]*3)
    assert store.strongest_competitor(basis(3),'guest_1')[0]=='guest_3'
    other.delete('guest_3')
    assert store.strongest_competitor(basis(3),'guest_1')[0]=='guest_2'  # tie at 0
    assert store.list_profiles()[0]['guest_id']=='guest_1'
    assert store.index_info()['enrollment_vectors']==6

def test_vectorized_matches_original_loop_randomized(tmp_path):
    rng=np.random.default_rng(827)
    store=VoiceprintStore(str(tmp_path/'p.sqlite3'))
    profiles={}
    for i in range(75):
        refs=[]
        for j in range(3):
            x=rng.normal(size=192).astype(np.float32)
            x/=np.linalg.norm(x)
            refs.append(x)
        store.put(f'guest_{i:03}',refs)
        profiles[f'guest_{i:03}']=refs
    for i in range(5):
        p=rng.normal(size=192).astype(np.float32)
        p/=np.linalg.norm(p)
        claimed=f'guest_{i:03}'
        out=store.strongest_competitor(p,claimed)
        scores={gid:float(np.median([np.dot(p,v) for v in refs]))
                for gid,refs in profiles.items() if gid!=claimed}
        expected=max(scores,key=scores.get)
        assert out[0]==expected
        assert abs(out[1]-scores[expected])<1e-6

def test_staff_endpoint_and_guest_privacy(tmp_path,monkeypatch):
    from helbling_voice_api.voiceprint import AudioError
    class Fake:
        def encode(self,b): return basis(1)
    svc=VoiceprintService(Fake(),VoiceprintStore(str(tmp_path/'x.sqlite3')))
    svc.store.put('guest_a',[basis(1)]*3)
    app.dependency_overrides[get_service]=lambda:svc
    monkeypatch.setenv('VOICEPRINT_SERVICE_TOKEN','long-enough-test-token-abcdef')
    try:
        with TestClient(app) as client:
            assert client.get('/api/voiceprint/guests').status_code==401
            headers={'X-Voice-Service-Token':'long-enough-test-token-abcdef'}
            data=client.get('/api/voiceprint/guests',headers=headers).json()
            assert data['guests'][0]['guest_id']=='guest_a'
            assert 'vectors' not in str(data)
            info=client.get('/api/voiceprint/info',headers=headers).json()
            assert info['storage']['enrolled_guests']==1
            assert 'voiceprints.sqlite3' not in client.get('/guest').text
            assert '/admin' in client.get('/').text
    finally: app.dependency_overrides.clear()

def test_configured_relative_paths_are_anchored_to_project(tmp_path,monkeypatch):
    from helbling_voice_api.voiceprint import _project_path
    from helbling_voice_api import voiceprint as mod
    project_root = mod.Path(mod.__file__).resolve().parent.parent
    monkeypatch.chdir(tmp_path)
    assert _project_path('private_data/voiceprints.sqlite3') == project_root/'private_data'/'voiceprints.sqlite3'
    assert _project_path('models/speechbrain-ecapa') == project_root/'models'/'speechbrain-ecapa'
    assert _project_path(str(tmp_path/'absolute.sqlite3')) == tmp_path/'absolute.sqlite3'
