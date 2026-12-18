import React, { useEffect, useRef, useState } from 'react'
import { ArrowUp, LockKeyhole, Square, Volume2 } from 'lucide-react'
import { Bot } from './avatars'
import './voice-turns.css'

// Use a local voice only. Never send a private answer to another speech API.
export function ReadAnswer({ text, variant }) {
  const synth = window.speechSynthesis
  const utterance = useRef()
  const [playing, setPlaying] = useState(false)
  const [available, setAvailable] = useState(false)
  function stop() {
    if (!utterance.current) return
    utterance.current = null
    synth?.cancel()
    setPlaying(false)
  }
  useEffect(() => {
    if (!synth || !window.SpeechSynthesisUtterance) return
    const refresh = () => setAvailable(synth.getVoices().some((v) => v.localService))
    refresh()
    synth.addEventListener('voiceschanged', refresh)
    document.addEventListener('visibilitychange', stop)
    return () => {
      synth.removeEventListener('voiceschanged', refresh)
      document.removeEventListener('visibilitychange', stop)
      stop()
    }
  }, [text])
  if (!available) return null
  function play() {
    if (utterance.current) return stop()
    const voices = synth.getVoices().filter((v) => v.localService)
    const voice =
      voices.find((v) => v.lang === navigator.language) ?? voices.find((v) => v.default) ?? voices[0]
    if (!voice) return
    const line = new SpeechSynthesisUtterance(text.replace(/https?:\/\/\S+|[*#`]/g, ' '))
    line.voice = voice
    line.lang = voice.lang
    line.onstart = () => {
      if (utterance.current === line) setPlaying(true)
    }
    line.onend = line.onerror = () => {
      if (utterance.current === line) {
        utterance.current = null
        setPlaying(false)
      }
    }
    synth.cancel()
    utterance.current = line
    synth.speak(line)
  }
  return (
    <button
      type="button"
      className="rally-play"
      onClick={play}
      aria-pressed={playing}
      aria-label={playing ? 'Stop speaking' : 'Read aloud on this device'}
    >
      <Bot variant={variant} size={22} mood={playing ? 'success' : 'idle'} />
      {playing ? <Square size={14} /> : <Volume2 size={15} />}
    </button>
  )
}

// A linked call can contribute only the caller's own turns. Keep the provider's
// speech out of the command path. Linking is opt-in and never backfills.
export function VoiceTurns({ words = [], room, act, active }) {
  const [linked, setLinked] = useState(false)
  const [answers, setAnswers] = useState({})
  const alive = useRef(false)
  const seen = useRef(new Set())
  const queue = useRef(Promise.resolve())
  const list = words.map((w, index) => ({ ...w, key: w.at || String(index) }))
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  function ask(item) {
    if (item.role !== 'end_user' || !item.text.trim()) return
    setAnswers((prev) => ({ ...prev, [item.key]: { pending: true } }))
    const fields = { private: true, spoken: true, text: item.text, nonce: crypto.randomUUID() }
    queue.current = queue.current.then(async () => {
      if (!alive.current) return
      const result = await act('send', fields).catch(() => null)
      if (!alive.current) return
      setAnswers((prev) => ({ ...prev, [item.key]: result || { failed: true } }))
    })
  }
  useEffect(() => {
    for (const item of list) {
      if (!seen.current.has(item.key) && active && linked) ask(item)
      seen.current.add(item.key)
    }
  }, [words, active, linked])
  return (
    <div className="voice-turns">
      {active && (
        <label>
          <input type="checkbox" checked={linked} onChange={(e) => setLinked(e.target.checked)} />
          Send my next turns to private chat
        </label>
      )}
      {list.map((item) => {
        const result = answers[item.key]
        return (
          <div key={item.key} className="voice-line">
            <b>{item.role === 'agent' ? 'Mazed' : 'You'}</b>
            <div>{item.text}</div>
            {item.role === 'end_user' && (!result || result.failed) && (
              <button type="button" className="voice-ask" onClick={() => ask(item)}>
                <LockKeyhole />
                {result?.failed ? 'Retry privately' : 'Ask in private chat'}
                <ArrowUp />
              </button>
            )}
            {result && !result.failed && (
              <div className="voice-result">
                {result.pending ? (
                  <Bot variant={room.avatar} size={24} mood="thinking" />
                ) : (
                  <>
                    <b>Private · Rally</b>
                    <div>{result.answer || 'Check your private chat.'}</div>
                    {result.answer && !active && <ReadAnswer text={result.answer} variant={room.avatar} />}
                    {result.preview && room.share?.id === result.preview.id && (
                      <>
                        <blockquote>{result.preview.text}</blockquote>
                        <button
                          type="button"
                          className="voice-ask"
                          onClick={() => act('share', { id: result.preview.id, yes: true })}
                        >
                          Send to {room.name}
                        </button>
                        <button
                          type="button"
                          className="voice-ask"
                          onClick={() => act('share', { id: result.preview.id, yes: false })}
                        >
                          Keep private
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
