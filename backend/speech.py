import hashlib
import json
import threading

from . import connections
from .domain import stamp,uid
from .store import Conflict

LOCKS=[threading.Lock() for _ in range(32)]


def job_lock(key):return LOCKS[int(hashlib.sha256(key.encode()).hexdigest()[:8],16)%len(LOCKS)]


def explanation(machine,incident,language):
    if incident.get('resolution')=='owner_review':
        return {'hi':machine['name']+': मालिक की समीक्षा के बाद चेतावनी बंद की गई। मरम्मत की पुष्टि नहीं हुई है।','kn':machine['name']+': ಮಾಲೀಕರ ಪರಿಶೀಲನೆಯ ನಂತರ ಎಚ್ಚರಿಕೆಯನ್ನು ಮುಚ್ಚಲಾಗಿದೆ. ದುರಸ್ತಿಯ ದೃಢೀಕರಣವಾಗಿಲ್ಲ.','en':machine['name']+': this alert was closed after owner review. A repair has not been verified. '+incident.get('review',{}).get('notes','')}.get(language,'Owner-reviewed alert closed.')
    if incident.get('status')=='resolved' and incident.get('verificationId'):
        return {'hi':machine['name']+': मरम्मत की जानकारी सेव है और मरम्मत के बाद की जाँच में आवाज़ सीखी हुई सामान्य सीमा में थी। आगे भी नियमित जाँच करते रहें।','kn':machine['name']+': ದುರಸ್ತಿ ಮಾಹಿತಿ ಉಳಿದಿದೆ ಮತ್ತು ದುರಸ್ತಿ ನಂತರದ ಪರೀಕ್ಷೆಯಲ್ಲಿ ಶಬ್ದ ಕಲಿತ ಸಾಮಾನ್ಯ ಮಿತಿಯಲ್ಲಿತ್ತು. ನಿಯಮಿತ ಪರೀಕ್ಷೆ ಮುಂದುವರಿಸಿ.','en':machine['name']+': repair notes are saved, and a fresh check after the repair was within its learned sound range. Continue regular checks.'}[language]
    score=incident['evidence']['score'];band=incident['evidence']['band']
    if language=='hi':return f"{machine['name']}: लगातार तीन जाँचों में आवाज़ सामान्य से अलग मिली है। बदलाव का स्कोर {score:.2f} है। यह किसी खास खराबी की पुष्टि नहीं है। मैकेनिक से जाँच करवाएँ और मरम्मत की योजना को मंज़ूरी दें। मशीन रोकने का निर्णय मालिक का है।"
    if language=='kn':return f"{machine['name']}: ಸತತ ಮೂರು ತಪಾಸಣೆಗಳಲ್ಲಿ ಶಬ್ದವು ಸಾಮಾನ್ಯಕ್ಕಿಂತ ಬದಲಾಗಿದೆ. ಬದಲಾವಣೆಯ ಅಂಕ {score:.2f}. ಇದು ನಿರ್ದಿಷ್ಟ ದೋಷದ ದೃಢೀಕರಣವಲ್ಲ. ಮೆಕ್ಯಾನಿಕ್ ಮೂಲಕ ತಪಾಸಣೆ ಮಾಡಿಸಿ, ದುರಸ್ತಿ ಯೋಜನೆಯನ್ನು ಅನುಮೋದಿಸಿ. ಯಂತ್ರ ನಿಲ್ಲಿಸುವ ನಿರ್ಧಾರ ಮಾಲೀಕರದ್ದು."
    return f"{machine['name']} had a persistent acoustic change in three compatible checks. The deviation score was {score:.2f}, with the strongest change in {band}. Arrange an inspection. This does not identify a specific failed component or predict a failure date. Only the owner decides whether to stop the machine."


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
