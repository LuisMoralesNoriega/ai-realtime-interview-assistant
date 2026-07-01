import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import './App.css';

const socket = io('http://localhost:3000');

const SILENCE_DELAY_MS = 1800;
const FORCE_SEND_MS = 6000;
const MIN_WORDS_TO_SEND = 6;
const MIN_WORDS_TO_BUFFER = 2;

const RECOGNITION_WATCHDOG_MS = 5000;
const RECOGNITION_STALE_MS = 15000;
const RECOGNITION_ROTATE_MS = 25000;

type TranslationResult = {
  id: string;
  originalMessage: string;
  translatedMessage: string;
  targetLanguage: string;
  createdAt: string;
  isStreaming?: boolean;
};

type InterviewSuggestion = {
  id: string;
  question: string;
  result: string;
  createdAt: string;
};

function App() {
  const [message, setMessage] = useState('');
  const [targetLanguage, setTargetLanguage] = useState('English');
  const [translations, setTranslations] = useState<TranslationResult[]>([]);
  const [liveTranslations, setLiveTranslations] = useState<TranslationResult[]>([]);
  const [suggestedAnswers, setSuggestedAnswers] = useState<InterviewSuggestion[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [currentCaption, setCurrentCaption] = useState('');
  const [currentTranslation, setCurrentTranslation] = useState('');
  const [questionBuffer, setQuestionBuffer] = useState('');
  const [isAnalyzingQuestion, setIsAnalyzingQuestion] = useState(false);
  const [error, setError] = useState('');

  const recognitionRef = useRef<any>(null);
  const isCapturingRef = useRef(false);

  const finalTranscriptRef = useRef('');
  const speechBufferRef = useRef('');
  const lastSentFullTextRef = useRef('');
  const recentSentSegmentsRef = useRef<string[]>([]);

  const lastRecognitionResultAtRef = useRef<number>(0);
  const recognitionWatchdogRef = useRef<number | null>(null);
  const recognitionRotateTimeoutRef = useRef<number | null>(null);

  const silenceTimeoutRef = useRef<number | null>(null);
  const forceSendIntervalRef = useRef<number | null>(null);

  const normalizeText = (text: string): string =>
    text
      .toLowerCase()
      .replace(/[^\w\s]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const clearSilenceTimer = () => {
    if (silenceTimeoutRef.current) {
      clearTimeout(silenceTimeoutRef.current);
      silenceTimeoutRef.current = null;
    }
  };

  const clearForceSendInterval = () => {
    if (forceSendIntervalRef.current) {
      clearInterval(forceSendIntervalRef.current);
      forceSendIntervalRef.current = null;
    }
  };

  const clearRecognitionWatchdog = () => {
    if (recognitionWatchdogRef.current) {
      clearInterval(recognitionWatchdogRef.current);
      recognitionWatchdogRef.current = null;
    }
  };

  const clearRecognitionRotateTimer = () => {
    if (recognitionRotateTimeoutRef.current) {
      clearTimeout(recognitionRotateTimeoutRef.current);
      recognitionRotateTimeoutRef.current = null;
    }
  };

  const startRecognitionWatchdog = () => {
    clearRecognitionWatchdog();

    recognitionWatchdogRef.current = window.setInterval(() => {
      if (!isCapturingRef.current) return;

      const lastResultAt = lastRecognitionResultAtRef.current;

      if (!lastResultAt) return;

      const timeWithoutResults = Date.now() - lastResultAt;

      if (timeWithoutResults < RECOGNITION_STALE_MS) return;

      console.warn('Speech recognition seems stale. Restarting...');

      lastRecognitionResultAtRef.current = Date.now();

      try {
        recognitionRef.current?.abort();
      } catch (error) {
        console.warn('Speech recognition watchdog restart ignored:', error);
      }
    }, RECOGNITION_WATCHDOG_MS);
  };

  const scheduleRecognitionRotation = () => {
    clearRecognitionRotateTimer();

    recognitionRotateTimeoutRef.current = window.setTimeout(() => {
      if (!isCapturingRef.current) return;

      console.warn('Rotating speech recognition session...');

      try {
        finalTranscriptRef.current = '';
        speechBufferRef.current = '';
        lastSentFullTextRef.current = '';

        recognitionRef.current?.abort();
      } catch (error) {
        console.warn('Speech recognition rotation ignored:', error);
      }
    }, RECOGNITION_ROTATE_MS);
  };

  const getNewSegment = (currentText: string, previousText: string): string => {
    const current = currentText.trim();
    const previous = previousText.trim();

    if (!current) return '';
    if (!previous) return current;

    if (current === previous) return '';
    if (previous.includes(current)) return '';

    if (current.startsWith(previous)) {
      return current.slice(previous.length).trim();
    }

    const currentWords = current.split(/\s+/);
    const previousWords = previous.split(/\s+/);

    let overlap = 0;

    for (let i = 1; i <= Math.min(currentWords.length, previousWords.length); i++) {
      const previousTail = previousWords.slice(-i).join(' ');
      const currentHead = currentWords.slice(0, i).join(' ');

      if (previousTail === currentHead) {
        overlap = i;
      }
    }

    return currentWords.slice(overlap).join(' ').trim();
  };

  const wasRecentlySent = (text: string): boolean => {
    const normalized = normalizeText(text);

    if (!normalized) return true;

    return recentSentSegmentsRef.current.includes(normalized);
  };

  const registerSentSegment = (text: string) => {
    const normalized = normalizeText(text);

    if (!normalized) return;

    recentSentSegmentsRef.current = [
      normalized,
      ...recentSentSegmentsRef.current,
    ].slice(0, 10);
  };

  const appendToQuestionBuffer = (segment: string) => {
    const cleanSegment = segment.trim();

    if (!cleanSegment) return;

    setQuestionBuffer((previous) => {
      const cleanPrevious = previous.trim();

      if (!cleanPrevious) return cleanSegment;

      return `${cleanPrevious} ${cleanSegment}`.trim();
    });
  };

  const sendSpeechBuffer = () => {
    const currentText = speechBufferRef.current.trim();

    if (!currentText) return;

    const newSegment = getNewSegment(currentText, lastSentFullTextRef.current);
    const wordCount = newSegment.split(/\s+/).filter(Boolean).length;

    if (!newSegment) return;
    if (wasRecentlySent(newSegment)) return;

    lastSentFullTextRef.current = currentText;
    registerSentSegment(newSegment);

    if (wordCount >= MIN_WORDS_TO_BUFFER) {
      appendToQuestionBuffer(newSegment);
    }

    if (wordCount < MIN_WORDS_TO_SEND) {
      return;
    }

    setCurrentTranslation('Translating...');

    socket.emit('translate_message', {
      message: newSegment,
      targetLanguage: 'Spanish',
      mode: 'live_caption',
    });
  };

  const analyzeQuestionBuffer = () => {
    const textToAnalyze = questionBuffer.trim();

    if (!textToAnalyze) return;

    setIsAnalyzingQuestion(true);

    socket.emit('analyze_interview_question', {
      question: textToAnalyze,
    });

    setQuestionBuffer('');
  };

  const clearQuestionBuffer = () => {
    setQuestionBuffer('');
  };

  useEffect(() => {
    socket.on('translation_started', (data) => {
      if (data.mode === 'live_caption') {
        setCurrentTranslation('Translating...');

        setLiveTranslations((previous) => [
          {
            id: data.id,
            originalMessage: data.originalMessage,
            translatedMessage: '',
            targetLanguage: data.targetLanguage,
            createdAt: data.createdAt,
            isStreaming: true,
          },
          ...previous,
        ]);

        return;
      }

      setTranslations((previous) => [
        {
          id: data.id,
          originalMessage: data.originalMessage,
          translatedMessage: '',
          targetLanguage: data.targetLanguage,
          createdAt: data.createdAt,
          isStreaming: true,
        },
        ...previous,
      ]);
    });

    socket.on('translation_chunk', (data) => {
      if (data.mode === 'live_caption') {
        setCurrentTranslation((previous) =>
          previous === 'Translating...' ? data.chunk : previous + data.chunk,
        );

        setLiveTranslations((previous) =>
          previous.map((item) =>
            item.id === data.id
              ? {
                  ...item,
                  translatedMessage: item.translatedMessage + data.chunk,
                }
              : item,
          ),
        );

        return;
      }

      setTranslations((previous) =>
        previous.map((item) =>
          item.id === data.id
            ? {
                ...item,
                translatedMessage: item.translatedMessage + data.chunk,
              }
            : item,
        ),
      );
    });

    socket.on('translation_completed', (data) => {
      if (data.mode === 'live_caption') {
        setLiveTranslations((previous) =>
          previous.map((item) =>
            item.id === data.id ? { ...item, isStreaming: false } : item,
          ),
        );

        setCurrentTranslation('');
        return;
      }

      setTranslations((previous) =>
        previous.map((item) =>
          item.id === data.id ? { ...item, isStreaming: false } : item,
        ),
      );

      setIsLoading(false);
    });

    socket.on('interview_analysis_completed', (data) => {
      setSuggestedAnswers((previous) => [
        {
          id: `${Date.now()}-${Math.random()}`,
          question: data.question,
          result: data.result,
          createdAt: data.createdAt,
        },
        ...previous,
      ]);

      setIsAnalyzingQuestion(false);
    });

    return () => {
      socket.off('translation_started');
      socket.off('translation_chunk');
      socket.off('translation_completed');
      socket.off('interview_analysis_completed');

      recognitionRef.current?.stop();
      clearSilenceTimer();
      clearForceSendInterval();
      clearRecognitionWatchdog();
      clearRecognitionRotateTimer();
    };
  }, []);

  const handleTranslate = () => {
    if (!message.trim()) return;

    setError('');
    setIsLoading(true);

    socket.emit('translate_message', {
      message,
      targetLanguage,
      mode: 'translator',
    });

    setMessage('');
  };

  const startLiveSpeechRecognition = () => {
    const SpeechRecognition =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setError('Speech Recognition is not supported in this browser.');
      return;
    }

    setError('');
    setIsCapturing(true);
    isCapturingRef.current = true;

    setCurrentCaption('');
    setCurrentTranslation('');
    setLiveTranslations([]);
    setSuggestedAnswers([]);
    setQuestionBuffer('');
    setIsAnalyzingQuestion(false);

    speechBufferRef.current = '';
    finalTranscriptRef.current = '';
    lastSentFullTextRef.current = '';
    recentSentSegmentsRef.current = [];
    lastRecognitionResultAtRef.current = Date.now();

    clearSilenceTimer();
    clearForceSendInterval();
    clearRecognitionWatchdog();
    clearRecognitionRotateTimer();

    const recognition = new SpeechRecognition();
    recognitionRef.current = recognition;

    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onresult = (event: any) => {
      lastRecognitionResultAtRef.current = Date.now();

      let interimTranscript = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcriptPart = event.results[i][0].transcript.trim();

        if (!transcriptPart) continue;

        if (event.results[i].isFinal) {
          finalTranscriptRef.current = `${finalTranscriptRef.current} ${transcriptPart}`
            .replace(/\s+/g, ' ')
            .trim();
        } else {
          interimTranscript = `${interimTranscript} ${transcriptPart}`
            .replace(/\s+/g, ' ')
            .trim();
        }
      }

      const fullTranscript = `${finalTranscriptRef.current} ${interimTranscript}`
        .replace(/\s+/g, ' ')
        .trim();

      if (!fullTranscript) return;

      speechBufferRef.current = fullTranscript;
      setCurrentCaption(fullTranscript);

      clearSilenceTimer();

      silenceTimeoutRef.current = window.setTimeout(() => {
        sendSpeechBuffer();
      }, SILENCE_DELAY_MS);
    };

    recognition.onerror = (event: any) => {
      console.warn('Speech recognition event:', event.error);

      if (event.error === 'no-speech' || event.error === 'aborted') {
        setError('');
        return;
      }

      if (event.error === 'audio-capture') {
        setError('No microphone or audio input was detected.');
        return;
      }

      if (event.error === 'not-allowed') {
        setError('Microphone permission was denied.');
        stopLiveSpeechRecognition();
        return;
      }

      if (event.error === 'network') {
        setError('');
        return;
      }

      setError('');
    };

    recognition.onend = () => {
      if (!isCapturingRef.current) return;

      setTimeout(() => {
        try {
          recognition.start();
          lastRecognitionResultAtRef.current = Date.now();
          scheduleRecognitionRotation();
        } catch (restartError) {
          console.warn('Speech recognition restart ignored:', restartError);
        }
      }, 500);
    };

    recognition.start();
    startRecognitionWatchdog();
    scheduleRecognitionRotation();

    forceSendIntervalRef.current = window.setInterval(() => {
      sendSpeechBuffer();
    }, FORCE_SEND_MS);
  };

  const stopLiveSpeechRecognition = () => {
    sendSpeechBuffer();

    isCapturingRef.current = false;
    setIsCapturing(false);

    recognitionRef.current?.stop();
    clearSilenceTimer();
    clearForceSendInterval();
    clearRecognitionWatchdog();
    clearRecognitionRotateTimer();
  };

  const clearHistory = () => {
    setTranslations([]);
    setLiveTranslations([]);
    setSuggestedAnswers([]);
    setCurrentCaption('');
    setCurrentTranslation('');
    setQuestionBuffer('');
    setIsAnalyzingQuestion(false);
    setError('');

    speechBufferRef.current = '';
    finalTranscriptRef.current = '';
    lastSentFullTextRef.current = '';
    recentSentSegmentsRef.current = [];
    lastRecognitionResultAtRef.current = Date.now();

    clearSilenceTimer();

    if (!isCapturingRef.current) {
      clearForceSendInterval();
      clearRecognitionWatchdog();
      clearRecognitionRotateTimer();
    }
  };

  const formatAssistantResult = (result: string) => {
    const cleanQuestion = result
      .match(
        /Clean question:\s*([\s\S]*?)(?=Suggested answer in English:|Spanish meaning:|What they want to know:|Question \d+:|$)/i,
      )?.[1]
      ?.trim();

    const suggestedAnswer = result
      .match(
        /Suggested answer in English:\s*([\s\S]*?)(?=Spanish meaning:|What they want to know:|Question \d+:|$)/i,
      )?.[1]
      ?.trim();

    const spanishMeaning = result
      .match(
        /Spanish meaning:\s*([\s\S]*?)(?=What they want to know:|Question \d+:|$)/i,
      )?.[1]
      ?.trim();

    const intent = result
      .match(/What they want to know:\s*([\s\S]*?)(?=Question \d+:|$)/i)?.[1]
      ?.trim();

    const hasStructuredFormat = cleanQuestion || suggestedAnswer || spanishMeaning || intent;

    if (!hasStructuredFormat) {
      return <pre>{result}</pre>;
    }

    return (
      <>
        {cleanQuestion && (
          <div className="assistant-section">
            <div className="assistant-label">Clean question</div>
            <p>{cleanQuestion}</p>
          </div>
        )}

        {suggestedAnswer && (
          <div className="assistant-section suggested-main">
            <div className="assistant-label">Suggested answer</div>
            <p>{suggestedAnswer}</p>
          </div>
        )}

        {(spanishMeaning || intent) && (
          <details className="assistant-details">
            <summary>More details</summary>

            {spanishMeaning && (
              <div className="assistant-section">
                <div className="assistant-label">Spanish meaning</div>
                <p>{spanishMeaning}</p>
              </div>
            )}

            {intent && (
              <div className="assistant-section">
                <div className="assistant-label">What they want to know</div>
                <p>{intent}</p>
              </div>
            )}
          </details>
        )}
      </>
    );
  };

  return (
    <main className="container">
      <section className="card">
        <h1>AI Real-Time Translator</h1>
        <p>React + NestJS + WebSockets + Groq LLM</p>

        <textarea
          placeholder="Write a message..."
          value={message}
          onChange={(event) => setMessage(event.target.value)}
        />

        <select
          value={targetLanguage}
          onChange={(event) => setTargetLanguage(event.target.value)}
        >
          <option>English</option>
          <option>Spanish</option>
          <option>French</option>
          <option>Portuguese</option>
          <option>German</option>
        </select>

        <button onClick={handleTranslate} disabled={isLoading}>
          {isLoading ? 'Translating...' : 'Translate'}
        </button>

        <button type="button" onClick={clearHistory}>
          Clear history
        </button>

        <button
          type="button"
          onClick={
            isCapturing ? stopLiveSpeechRecognition : startLiveSpeechRecognition
          }
        >
          {isCapturing
            ? 'Stop Live Interview Assistant'
            : 'Start Live Interview Assistant'}
        </button>

        {error && <p className="error">{error}</p>}

        {isCapturing && (
          <div className="live-caption-box">
            <div className="caption-label">English</div>
            <p>{currentCaption || 'Listening...'}</p>

            <div className="caption-label">Spanish</div>
            <p>{currentTranslation || 'Waiting for translation...'}</p>
          </div>
        )}

        <div className="question-buffer-box">
          <strong>Question Buffer</strong>
          <p>
            This text will be analyzed only when you press Analyze Question.
          </p>

          <div className="question-buffer-content">
            {questionBuffer || 'Waiting for captured question text...'}
          </div>

          <button
            type="button"
            onClick={analyzeQuestionBuffer}
            disabled={!questionBuffer.trim() || isAnalyzingQuestion}
          >
            {isAnalyzingQuestion ? 'Analyzing...' : 'Analyze Question'}
          </button>

          <button
            type="button"
            onClick={clearQuestionBuffer}
            disabled={!questionBuffer.trim()}
          >
            Clear Question Buffer
          </button>
        </div>

        <div className="live-layout">
          <section className="live-column">
            <h3>Live Translation</h3>

            {liveTranslations.length === 0 && (
              <p className="empty-helper">Waiting for translations...</p>
            )}

            {liveTranslations.length > 0 && (
              <section className="live-history">
                {liveTranslations.slice(0, 20).map((item) => (
                  <article className="live-history-card" key={item.id}>
                    <small>{new Date(item.createdAt).toLocaleTimeString()}</small>

                    <p className="history-spanish">{item.translatedMessage}</p>

                    <details>
                      <summary>Original English</summary>
                      <p>{item.originalMessage}</p>
                    </details>
                  </article>
                ))}
              </section>
            )}
          </section>

          <section className="assistant-column">
            <h3>Interview Assistant</h3>

            {suggestedAnswers.length === 0 && (
              <p className="empty-helper">Waiting for analyzed questions...</p>
            )}

            {suggestedAnswers.slice(0, 8).map((item) => (
              <article className="suggested-answer-box" key={item.id}>
                <small>{new Date(item.createdAt).toLocaleTimeString()}</small>

                <details>
                  <summary>Raw analyzed text</summary>
                  <p>{item.question}</p>
                </details>

                <div className="assistant-result">
                  {formatAssistantResult(item.result)}
                </div>
              </article>
            ))}
          </section>
        </div>
      </section>

      <section className="results">
        {translations.map((item) => (
          <article className="result-card" key={item.id}>
            <small>{new Date(item.createdAt).toLocaleString()}</small>

            <div className="message-block">
              <div className="message-label">Original</div>
              <div className="message-bubble">{item.originalMessage}</div>
            </div>

            <div className="message-block">
              <div className="message-label">
                Translated to {item.targetLanguage}
              </div>

              <div className="message-bubble">{item.translatedMessage}</div>

              {item.isStreaming && (
                <p style={{ marginTop: '8px', fontStyle: 'italic' }}>
                  Translating...
                </p>
              )}
            </div>
          </article>
        ))}
      </section>
    </main>
  );
}

export default App;