import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'

const FUN_FACTS = [
  '🧠 The average link is clicked 2.7 times before being forgotten forever.',
  '🎯 Emoji links get 3x more clicks than boring ones. Science!',
  '🦄 Every emoji link created makes a unicorn smile somewhere.',
  '🌈 Over 3,000 emoji combinations possible. Yours is unique!',
  '🚀 The fastest emoji link was shared 100 times in 10 minutes.',
  '🎪 Links with 🎉 get the most clicks. Party energy is real.',
  '🔮 Studies show emoji URLs are 47% more memorable. Probably.',
  '🍕 The most popular emoji link of all time was just 🍕🍕🍕.',
]

const BOUNCING_EMOJI = ['🔗', '✨', '🚀']

export default function LandingPage() {
  const [factIndex, setFactIndex] = useState(0)
  const [factVisible, setFactVisible] = useState(true)

  useEffect(() => {
    const interval = setInterval(() => {
      setFactVisible(false)
      setTimeout(() => {
        setFactIndex((i) => (i + 1) % FUN_FACTS.length)
        setFactVisible(true)
      }, 400)
    }, 4000)
    return () => clearInterval(interval)
  }, [])

  return (
    <div className="landing">
      <section className="landing-hero">
        <div className="landing-emoji-row">
          {BOUNCING_EMOJI.map((emoji, i) => (
            <span
              key={i}
              className="landing-bounce-emoji"
              style={{ animationDelay: `${i * 0.2}s` }}
            >
              {emoji}
            </span>
          ))}
        </div>

        <h1 className="landing-heading">
          Make links{' '}
          <span className="landing-rainbow">unforgettable</span>
        </h1>

        <p className="landing-subtitle">
          Paste a URL. Get emoji magic. Share the chaos.
        </p>

        <div className="landing-cta-row">
          <Link to="/signup" className="btn-primary landing-cta-primary">
            Get Started Free
          </Link>
          <Link to="/trending" className="btn-ghost landing-cta-ghost">
            See Trending
          </Link>
        </div>
      </section>

      <section className="landing-funfacts">
        <div
          className="landing-funfact"
          style={{
            opacity: factVisible ? 1 : 0,
            transform: factVisible ? 'translateY(0)' : 'translateY(8px)',
          }}
        >
          {FUN_FACTS[factIndex]}
        </div>
      </section>
    </div>
  )
}
