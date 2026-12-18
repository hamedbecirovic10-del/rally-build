import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { LoaderCircle, Moon, Sun, X } from 'lucide-react'
import { Bot } from './avatars'

export function Icon({ label, children, className = '', ...props }) {
  return (
    <button className={'icon ' + className} title={label} aria-label={label} type="button" {...props}>
      {children}
    </button>
  )
}
export function ThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme)
  const dark = theme === 'dark'
  const next = dark ? 'light' : 'dark'

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="color-scheme"]').content = theme
    document.querySelector('meta[name="theme-color"]').content = dark ? '#191a1d' : '#ffffff'
  }, [theme, dark])

  useEffect(() => {
    function sync(event) {
      if (event.key === 'rally.theme' || event.key === null) {
        setTheme(event.newValue === 'light' ? 'light' : 'dark')
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  function toggle() {
    setTheme(next)
    try {
      localStorage.setItem('rally.theme', next)
    } catch {
      // The selected theme still applies for this page when storage is disabled.
    }
  }

  return (
    <Icon
      className="theme-toggle"
      data-testid="theme-toggle"
      label={'Switch to ' + next + ' mode'}
      onClick={toggle}
    >
      {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </Icon>
  )
}

export function Brand() {
  return (
    <div className="brand">
      <Bot size={34} />
      Rally
    </div>
  )
}
export function Spin() {
  return <LoaderCircle className="spin" />
}
export function Modal({ title, close, children, plain = false }) {
  const ref = useRef()
  useEffect(() => {
    const node = ref.current
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      {plain ? (
        children
      ) : (
        <section>
          <header>
            <h2>{title}</h2>
            <Icon label="Close" onClick={close}>
              <X />
            </Icon>
          </header>
          {children}
        </section>
      )}
    </dialog>
  )
}
