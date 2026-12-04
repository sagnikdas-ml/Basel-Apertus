/** Browser-only audio clip collection for the Helbling research demo.
 * Keeps File/Blob objects and object URLs in this tab's memory. No localStorage,
 * IndexedDB, service workers, or server persistence. Clips are uploaded to the
 * local voiceprint endpoint only when the user explicitly selects Verify/Enroll.
 */
(function () {
  'use strict';

  class AudioClipCollection {
    constructor({listId, countId, maximum = 3, onChange = () => {}, onError = () => {}}) {
      this.list = document.getElementById(listId);
      this.count = document.getElementById(countId);
      if (!this.list || !this.count) throw new Error('Audio clip UI elements are missing.');
      this.maximum = maximum;
      this.onChange = onChange;
      this.onError = onError;
      this.clips = [];
      this.active = null;
      this.closed = false;
      this.render();
      window.addEventListener('pagehide', () => this.dispose(), {once: true});
    }

    get files() { return this.clips.map(c => c.file); }
    get isRecording() { return !!this.active; }

    addFiles(incoming) {
      if (this.closed) return;
      let refused = 0;
      for (const file of Array.from(incoming || [])) {
        if (this.clips.length >= this.maximum) { refused++; continue; }
        if (!(file instanceof Blob) || !file.size) { refused++; continue; }
        if (file.size > 8 * 1024 * 1024) { refused++; continue; }
        const displayName = file.name || `recording-${this.clips.length + 1}.webm`;
        // Avoid exact re-addition of the same browser File. The server additionally
        // rejects byte-identical recordings during verification/enrollment.
        const duplicated = this.clips.some(c => c.file.name === displayName &&
          c.file.size === file.size && c.file.lastModified === file.lastModified);
        if (duplicated) { refused++; continue; }
        this.clips.push({file, name: displayName, url: URL.createObjectURL(file)});
      }
      this.render();
      if (refused) this.onError(`${refused} file(s) skipped: max ${this.maximum} clips, 8 MB per clip, no empty or repeated files.`);
    }

    remove(index) {
      const clip = this.clips[index];
      if (!clip) return;
      URL.revokeObjectURL(clip.url);
      this.clips.splice(index, 1);
      this.render();
    }

    clear() {
      if (this.isRecording) { this.onError('Stop recording before clearing samples.'); return; }
      for (const clip of this.clips) URL.revokeObjectURL(clip.url);
      this.clips = [];
      this.render();
    }

    async startRecording() {
      if (this.closed || this.active) throw new Error('A recording is already in progress.');
      if (this.clips.length >= this.maximum) throw new Error('Remove a clip before recording another.');
      if (!navigator.mediaDevices || !window.MediaRecorder) throw new Error('This browser does not support microphone recording.');
      const stream = await navigator.mediaDevices.getUserMedia({audio: true});
      try {
        const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
        const chosen = types.find(t => MediaRecorder.isTypeSupported(t));
        const recorder = chosen ? new MediaRecorder(stream, {mimeType: chosen}) : new MediaRecorder(stream);
        const current = {stream, recorder, chunks: [], startedAt: Date.now()};
        this.active = current;
        recorder.ondataavailable = event => { if (event.data && event.data.size) current.chunks.push(event.data); };
        recorder.onerror = () => this.onError('Browser audio recording failed.');
        recorder.onstop = () => {
          current.stream.getTracks().forEach(track => track.stop());
          if (this.active === current) this.active = null;
          if (this.closed) return;
          const type = recorder.mimeType || 'audio/webm';
          const suffix = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
          const blob = new Blob(current.chunks, {type});
          if (blob.size < 1000) this.onError('Recording was too short or empty. Please record again.');
          else this.addFiles([new File([blob], `microphone-${current.startedAt}.${suffix}`, {type})]);
          this.render();
        };
        recorder.start();
        this.render();
      } catch (error) {
        stream.getTracks().forEach(track => track.stop());
        throw error;
      }
    }

    stopRecording() {
      if (!this.active) return;
      if (this.active.recorder.state === 'recording') this.active.recorder.stop();
    }

    dispose() {
      this.closed = true;
      if (this.active) {
        this.active.stream.getTracks().forEach(track => track.stop());
        this.active = null;
      }
      for (const clip of this.clips) URL.revokeObjectURL(clip.url);
      this.clips = [];
    }

    render() {
      if (this.closed) return;
      this.count.textContent = `${this.clips.length} of ${this.maximum} audio samples selected` +
        (this.active ? ' · recording now…' : '') +
        (this.clips.length ? ' · listen before submitting' : '');
      this.list.replaceChildren();
      this.clips.forEach((clip, index) => {
        const li = document.createElement('li');
        li.className = 'audio-clip';
        const head = document.createElement('div');
        head.className = 'audio-clip-header';
        const caption = document.createElement('span');
        caption.textContent = `Sample ${index + 1}: ${clip.name} (${(clip.file.size / 1024).toFixed(0)} KB)`;
        caption.title = clip.name;
        const remove = document.createElement('button');
        remove.className = 'secondary remove-clip';
        remove.type = 'button';
        remove.textContent = 'Remove';
        remove.setAttribute('aria-label', `Remove audio sample ${index + 1}`);
        remove.onclick = () => this.remove(index);
        const audio = document.createElement('audio');
        audio.controls = true;
        audio.preload = 'metadata';
        audio.src = clip.url;
        audio.setAttribute('aria-label', `Play audio sample ${index + 1}`);
        head.append(caption, remove);
        li.append(head, audio);
        this.list.append(li);
      });
      this.onChange(this);
    }
  }

  window.AudioClipCollection = AudioClipCollection;
})();
