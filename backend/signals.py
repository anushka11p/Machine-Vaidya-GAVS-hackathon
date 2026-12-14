"""Deterministic normal-only audio analysis. No fault classifier is claimed."""
import io
import wave
import numpy as np

BANDS=['Sound level','0–125 Hz','125–250 Hz','250–500 Hz','500–1k Hz','1–2k Hz','2–4k Hz','4–8k Hz']
THRESHOLD=3.5
SPECTRAL_FLOOR=1e-3


def analyze_wav(raw):
    try:
        with wave.open(io.BytesIO(raw),'rb') as wav:
            rate,channels,width,frames=wav.getframerate(),wav.getnchannels(),wav.getsampwidth(),wav.getnframes()
            if not 16000<=rate<=192000 or channels not in [1,2] or width!=2 or not 3<=frames/rate<=45.05:
                raise ValueError('Use 3–45 seconds of 16-bit PCM WAV, mono/stereo, sampled at 16–192 kHz.')
            samples=wav.readframes(frames)
            if len(samples)!=frames*channels*width: raise ValueError('The WAV recording is incomplete.')
            pcm=np.frombuffer(samples,dtype='<i2').astype(np.float64).reshape(-1,channels).mean(axis=1)/32768
    except (wave.Error,EOFError,OverflowError) as error:
        raise ValueError('Invalid PCM WAV recording. Record again or choose a PCM WAV file.') from error
    mean=float(pcm.mean()); centered=pcm-mean
    rms=float(np.sqrt(np.mean(centered**2))); peak=float(np.abs(pcm).max()); clipping=float(np.mean(np.abs(pcm)>=.99))
    if rms<.0005: raise ValueError('Recording is too quiet. Move to the marked listening position and try again.')
    if clipping>.01: raise ValueError('Audio is clipping. Move the phone farther away and repeat.')
    n=2048; count=min(96,len(pcm)//n)
    positions=np.linspace(0,len(pcm)-n,count).astype(int)
    windows=np.array([centered[start:start+n] for start in positions])*np.hanning(n)
    spectrum=(np.abs(np.fft.rfft(windows))**2).mean(axis=0)[:n//2]; spectrum[0]=0
    hz=np.arange(n//2)*rate/n
    edges=[0,125,250,500,1000,2000,4000,8000]
    bands=np.array([spectrum[(hz>=lo)&(hz<hi)].sum() for lo,hi in zip(edges,edges[1:])])
    vector=[float(np.log(max(rms,1e-8))),*np.log(np.maximum(bands/max(float(bands.sum()),1),SPECTRAL_FLOOR)).tolist()]
    waveform=[float(np.sqrt(np.mean(chunk**2))) for chunk in np.array_split(pcm,80)]
    return {'vector':vector,'rms':rms,'peak':peak,'clipping':clipping,'duration':len(pcm)/rate,'dominantHz':round(float(hz[spectrum.argmax()])),
            'waveform':waveform,'crestFactor':peak/rms,'kurtosis':float(np.mean(centered**4)/rms**4),'sampleRate':rate}


# Recording quality gate, run before scoring. public/insights.js qualityGate mirrors it.
# shortcut: demo limits; calibrate on field recordings before relying on them.
GATE={'min_rms':.002,'max_clipping':.001,'max_unsteady':.6,'min_level_ratio':.2}


def unsteadiness(features):
    levels=np.array([v for v in features.get('waveform',[]) if np.isfinite(v)])
    if len(levels)<8 or not levels.mean(): return 0.0
    return float(levels.std()/levels.mean())


def quality_gate(features,normal_rms=None):
    """Return None for a usable recording, or why the owner should record again. Never judges machine health."""
    if features['rms']<GATE['min_rms']: return 'Too quiet. Move the phone to the marked spot and check that the machine is running.'
    if features['clipping']>GATE['max_clipping']: return 'Too loud: the sound is clipping. Move the phone a little farther away.'
    if unsteadiness(features)>GATE['max_unsteady']: return 'The sound kept changing (talking, a door, or another machine starting). Record again when it is steady.'
    if normal_rms and features['rms']<normal_rms*GATE['min_level_ratio']: return 'Much quieter than this machine’s normal sound. Is it running? Check, then record again from the marked spot.'
    return None


def baseline(rows):
    vectors=np.array([row['features']['vector'] for row in rows])
    if len(vectors)<3: return None
    vectors[:,1:]=np.maximum(vectors[:,1:],np.log(SPECTRAL_FLOOR))
    center=np.median(vectors,axis=0)
    scale=np.maximum([.15,*([.35]*7)],1.4826*np.median(np.abs(vectors-center),axis=0))
    return {'center':center.tolist(),'scale':scale.tolist(),'count':len(rows)}


def score(features,normal):
    vector=np.array(features['vector']);vector[1:]=np.maximum(vector[1:],np.log(SPECTRAL_FLOOR))
    deviations=np.minimum(20,np.abs(vector-normal['center'])/normal['scale'])
    value=round(float(np.sort(deviations)[-3:].mean()),2)
    return {'score':value,'abnormal':value>=THRESHOLD,'band':BANDS[int(deviations.argmax())],'deviations':deviations.tolist()}


def diagnosis(recording,normal_rows):
    features=recording['features']; typical_rms=float(np.median([r['features']['rms'] for r in normal_rows]))
    typical_hz=float(np.median([r['features']['dominantHz'] for r in normal_rows]))
    ratio=features['rms']/max(typical_rms,1e-8); shift=features['dominantHz']-typical_hz
    evidence=[f"Strongest deviation: {recording['result']['band']}.",f"Sound energy is {ratio:.2f}× the confirmed normal median.",f"Dominant frequency changed from {typical_hz:.0f} to {features['dominantHz']:.0f} Hz."]
    checks=['Confirm the same speed, load and marked microphone position.','Check for nearby speech, another machine or a changed room sound.']
    if ratio>1.6: checks.append('Ask a mechanic to inspect mounting, alignment and lubrication; increased energy alone does not identify a fault.')
    if abs(shift)>max(100,typical_hz*.3): checks.append('Inspect changes in speed, belt tension, contact/rubbing and rotating assemblies.')
    if features.get('kurtosis',0)>6: checks.append('Impulsive sound is present: inspect for loose parts, repeated impacts or bearing wear.')
    checks.append('Repeat at the same position; arrange an inspection if the change persists.')
    value=recording['result']['score']
    return {'confirmedFault':False,'urgency':'inspect_promptly' if value>=7 else 'plan_inspection','title':'Persistent acoustic change',
            'summary':'A sustained change from this machine’s normal sound needs inspection. The acoustic model cannot confirm a failed component.',
            'evidence':evidence,'inspectionChecks':checks,'energyRatio':round(ratio,2),'frequencyShiftHz':round(shift),'modelVersion':'normal-audio-v2','calibration':'provisional'}
