import hashlib
import json
import threading

from . import connections
from .domain import stamp,uid
from .store import Conflict

LOCKS=[threading.Lock() for _ in range(32)]


def job_lock(key):return LOCKS[int(hashlib.sha256(key.encode()).hexdigest()[:8],16)%len(LOCKS)]


def explanation(machine,incident,language):
    messages={'changed': {'en': 'Its sound changed in three checks at the same load. Ask a mechanic to inspect it. This does not confirm a specific fault. You decide whether to stop the machine.', 'hi': 'एक ही लोड पर लगातार तीन जाँचों में आवाज़ बदली है। मैकेनिक से जाँच करवाएँ। इससे किसी खास खराबी की पुष्टि नहीं होती। मशीन रोकने का निर्णय आपका है।', 'kn': 'ಅದೇ ಲೋಡ್\u200cನಲ್ಲಿ ಸತತ ಮೂರು ಪರೀಕ್ಷೆಗಳಲ್ಲಿ ಶಬ್ದ ಬದಲಾಗಿದೆ. ಮೆಕ್ಯಾನಿಕ್ ಮೂಲಕ ಪರಿಶೀಲಿಸಿ. ಇದು ನಿರ್ದಿಷ್ಟ ದೋಷವನ್ನು ದೃಢಪಡಿಸುವುದಿಲ್ಲ. ಯಂತ್ರ ನಿಲ್ಲಿಸುವ ನಿರ್ಧಾರ ನಿಮ್ಮದು.'}, 'approved': {'en': 'The inspection plan is approved. Confirm the visit with your mechanic. After the repair, save what was found and fixed.', 'hi': 'जाँच की योजना मंज़ूर है। मैकेनिक से आने का समय तय करें। मरम्मत के बाद क्या पाया और ठीक किया, वह सेव करें।', 'kn': 'ಪರಿಶೀಲನೆ ಯೋಜನೆ ಅನುಮೋದಿಸಲಾಗಿದೆ. ಮೆಕ್ಯಾನಿಕ್ ಭೇಟಿ ಸಮಯ ದೃಢಪಡಿಸಿ. ದುರಸ್ತಿ ನಂತರ ಕಂಡುಬಂದ ಸಮಸ್ಯೆ ಮತ್ತು ಮಾಡಿದ ಕೆಲಸ ದಾಖಲಿಸಿ.'}, 'verification': {'en': 'Repair notes are saved. Record a fresh sound check at the same load to verify recovery. The repair is not verified yet.', 'hi': 'मरम्मत की जानकारी सेव है। पुष्टि के लिए उसी लोड पर नई आवाज़ रिकॉर्ड करें। मरम्मत की पुष्टि अभी बाकी है।', 'kn': 'ದುರಸ್ತಿ ಮಾಹಿತಿ ಉಳಿದಿದೆ. ದೃಢಪಡಿಸಲು ಅದೇ ಲೋಡ್\u200cನಲ್ಲಿ ಹೊಸ ಶಬ್ದ ರೆಕಾರ್ಡ್ ಮಾಡಿ. ದುರಸ್ತಿ ಇನ್ನೂ ದೃಢಪಟ್ಟಿಲ್ಲ.'}, 'verified': {'en': 'The check after the repair was within the learned normal range. Continue regular sound checks.', 'hi': 'मरम्मत के बाद की जाँच में आवाज़ सीखी हुई सामान्य सीमा में थी। आगे भी नियमित जाँच करें।', 'kn': 'ದುರಸ್ತಿ ನಂತರದ ಪರೀಕ್ಷೆಯಲ್ಲಿ ಶಬ್ದ ಕಲಿತ ಸಾಮಾನ್ಯ ಮಿತಿಯಲ್ಲಿತ್ತು. ನಿಯಮಿತ ಶಬ್ದ ಪರೀಕ್ಷೆ ಮುಂದುವರಿಸಿ.'}, 'reviewed': {'en': 'This alert was closed after owner review. A repair has not been verified.', 'hi': 'मालिक की जाँच के बाद चेतावनी बंद हुई। मरम्मत की पुष्टि नहीं हुई है।', 'kn': 'ಮಾಲೀಕರ ಪರಿಶೀಲನೆ ನಂತರ ಎಚ್ಚರಿಕೆ ಮುಚ್ಚಲಾಗಿದೆ. ದುರಸ್ತಿ ದೃಢಪಟ್ಟಿಲ್ಲ.'}}
    phase='reviewed' if incident.get('resolution')=='owner_review' else 'verified' if incident.get('status')=='resolved' and incident.get('verificationId') else 'verification' if incident.get('status')=='awaiting_verification' else 'approved' if incident.get('status')=='approved' else 'changed'
    return machine['name']+': '+messages[phase].get(language,messages[phase]['en'])


def incident_speech(store,incident_id,language,config):
    if language not in connections.LANGUAGES:raise ValueError('Choose English, Hindi or Kannada.')
    with job_lock('speech/'+incident_id+'/'+language):
        with store.connect() as db:
            row=db.execute('SELECT body FROM incidents WHERE id=?',(incident_id,)).fetchone()
            if not row:raise Conflict('Incident not found.')
            incident=json.loads(row['body']);machine=json.loads(db.execute('SELECT body FROM machines WHERE id=?',(incident['machineId'],)).fetchone()['body'])
            text=explanation(machine,incident,language)
            key=hashlib.sha256(json.dumps([incident_id,language,text,incident['status'],connections.config_fingerprint('speech',config)]).encode()).hexdigest()
            cached=db.execute('SELECT a.content FROM speech_cache s JOIN audio a ON a.id=s.audio_id WHERE s.cache_key=?',(key,)).fetchone()
            if cached:return cached['content'],True
        raw=connections.synthesize(text,language,config)
        with store.transaction() as db:
            current=db.execute('SELECT body FROM incidents WHERE id=?',(incident_id,)).fetchone()
            if not current or current['body']!=row['body']:raise Conflict('The incident changed while speech was generated. Reopen the current explanation.')
            audio_id=uid();store.put_audio(db,audio_id,raw);db.execute('INSERT INTO speech_cache VALUES (?,?)',(key,audio_id))
        return raw,False


def voice_transcription(store,event_id,language,config,actor):
    if language not in connections.LANGUAGES:raise ValueError('Choose English, Hindi or Kannada.')
    with job_lock('transcript/'+event_id):
        with store.connect() as db:
            row=db.execute('SELECT body FROM events WHERE id=?',(event_id,)).fetchone()
            if not row:raise Conflict('Voice report not found.')
            report=json.loads(row['body'])
            if report.get('title')!='Worker voice report' or not report.get('audioId'):raise ValueError('Only saved worker voice reports can be sent for speech transcription.')
            existing=report.get('transcriptions',{}).get(language)
            if not existing and report.get('transcription',{}).get('language','').split('-')[0]==language:existing=report['transcription']
            if existing:return {'transcription':existing,'state':store.state(db),'cached':True}
            audio=db.execute('SELECT content FROM audio WHERE id=?',(report['audioId'],)).fetchone()
            if not audio:raise Conflict('Original voice audio is not available on the server.')
            raw=audio['content']
        result=connections.transcribe(raw,language,config)
        transcript={**result,'createdAt':stamp(),'requestedBy':actor['id'],'reviewStatus':'machine_generated'}
        with store.transaction() as db:
            latest=json.loads(db.execute('SELECT body FROM events WHERE id=?',(event_id,)).fetchone()['body'])
            history=latest.setdefault('transcriptions',{})
            if latest.get('transcription'):history.setdefault(latest['transcription']['language'].split('-')[0],latest['transcription'])
            history[language]=transcript
            latest['transcription']=transcript
            db.execute('UPDATE events SET body=? WHERE id=?',(json.dumps(latest,ensure_ascii=False),event_id));db.execute('UPDATE metadata SET revision=revision+1 WHERE id=1')
            return {'transcription':transcript,'state':store.state(db),'cached':False}
