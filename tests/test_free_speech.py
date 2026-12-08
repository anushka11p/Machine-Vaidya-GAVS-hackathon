import io
import tempfile
import types
import unittest
import wave
import numpy
import scipy.signal
from pathlib import Path
from unittest.mock import patch

from backend import local_speech as speech


class FreeSpeechTests(unittest.TestCase):
    def setUp(self):
        self.folder=tempfile.TemporaryDirectory()
        self.directory=Path(self.folder.name)
        for name in ['model.bin','config.json','tokenizer.json','vocabulary.txt']:
            (self.directory/name).write_bytes(b'asset')
        self.config={'LOCAL_ASR_ENGINE':'faster_whisper','LOCAL_ASR_PATH':str(self.directory)}
        self.wav=io.BytesIO()
        with wave.open(self.wav,'wb') as output:
            output.setparams((1,2,16000,0,'NONE','not compressed'))
            output.writeframes(b'\0\0'*1600)
        self.cache=patch.object(speech,'_loaded_fast',None)
        self.cache.start()

    def tearDown(self):
        self.cache.stop()
        self.folder.cleanup()

    def test_default_engine_and_free_readiness_are_independent(self):
        self.assertEqual(speech.status({})['stt']['engine'],'Whisper base')
        self.assertEqual(speech.paths({})[1].name,'whisper-base')
        self.assertEqual(speech.paths({'LOCAL_ASR_ENGINE':'faster_whisper'})[1].name,'whisper-base-ct2')
        self.assertTrue(speech.status(self.config)['stt']['ready'])
        (self.directory/'tokenizer.json').unlink()
        self.assertFalse(speech.status(self.config)['stt']['ready'])

    def test_multilingual_int8_is_local_cached_and_serialized_through_lazy_iteration(self):
        from unittest.mock import Mock
        model=Mock()
        texts={'en':'synthetic report','hi':'मशीन की जाँच करें','kn':'ಯಂತ್ರವನ್ನು ಪರಿಶೀಲಿಸಿ'}
        def transcribe(samples,**kwargs):
            self.assertEqual(len(samples),1600)
            self.assertTrue(speech.ASR_LOCK.locked())
            def segments():
                self.assertTrue(speech.ASR_LOCK.locked())
                yield types.SimpleNamespace(text=' '+texts[kwargs['language']]+' ')
            return segments(),None
        model.transcribe.side_effect=transcribe
        factory=Mock(return_value=model)
        raw=self.wav.getvalue()
        with patch.dict('sys.modules',{'faster_whisper':types.SimpleNamespace(WhisperModel=factory),'torch':None}):
            for language in ['en','hi','kn']:
                result=speech.transcribe(raw,language,self.config)
                self.assertEqual(result,{'text':texts[language],'language':language,'provider':'local_whisper','model':'whisper-base-int8'})
        self.assertEqual(self.wav.getvalue(),raw)
        factory.assert_called_once_with(str(self.directory),device='cpu',compute_type='int8',cpu_threads=1,num_workers=1,local_files_only=True)
        self.assertEqual([call.kwargs['language'] for call in model.transcribe.call_args_list],['en','hi','kn'])
        self.assertFalse(speech.ASR_LOCK.locked())

    def test_failure_releases_lock_and_preserves_original(self):
        from unittest.mock import Mock
        model=Mock()
        model.transcribe.side_effect=RuntimeError('synthetic failure')
        raw=self.wav.getvalue()
        with patch.dict('sys.modules',{'faster_whisper':types.SimpleNamespace(WhisperModel=Mock(return_value=model))}):
            with self.assertRaisesRegex(speech.SpeechError,'original report is retained'):
                speech.transcribe(raw,'en',self.config)
        self.assertFalse(speech.ASR_LOCK.locked())
        self.assertEqual(self.wav.getvalue(),raw)

    def test_wrong_script_is_rejected_without_labeling_it_a_reliable_translation(self):
        for language,text in [('hi','Machin ki jaanch kare'),('kn','यंत्र की जाँच करें')]:
            for model in ['whisper-base','whisper-base-int8']:
                with self.assertRaisesRegex(speech.SpeechError,'original voice report is retained'):
                    speech._transcript_result(text,language,model)


if __name__=='__main__':unittest.main()
