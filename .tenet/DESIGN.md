# Design System

## Chosen Direction
- Selected mockup: `.tenet/visuals/2026-04-09-02-mockup-playful-pastel.html`
- Design rationale: Playful Pastel base with ADHD-level chaos. Warm, friendly, and approachable foundation cranked up with maximum fun energy — bouncing elements, color explosions, playful randomness, unexpected animations. The vibe is "a sugar-high toddler designed a URL shortener and it's actually great."

## Visual Principles
- Color palette:
  - Primary: #e85d75 (coral pink)
  - Secondary: #f4a259 (warm orange)
  - Accent 1: #7c6eb0 (purple)
  - Accent 2: #4ecdc4 (teal)
  - Accent 3: #ffe66d (yellow)
  - Accent 4: #ff6b6b (red)
  - Background: #fef7f0 (warm cream)
  - Card background: #ffffff
  - Text: #2d2b3d (dark purple-gray)
  - Muted text: #8b8698
- Typography: System UI / Segoe UI, with occasional playful weight jumps (400 to 900)
- Spacing: 8px base grid, generous padding (24-40px on cards)
- Border radius: 16-24px (very rounded, bubbly)

## Chaos Principles (ADHD Energy)
- Elements bounce, wiggle, and pulse — nothing sits perfectly still
- Confetti explosion on link creation (canvas-based, colorful)
- Emoji rain animation as background decoration
- Playful sound effects on interactions (optional, user-togglable)
- Random rotation on hover for cards/buttons (-3deg to 3deg)
- Color transitions that cycle through the accent palette
- Oversized emoji display with glow/shadow effects
- Celebration animations when links hit milestones
- Micro-interactions on everything — buttons squish, inputs wiggle on focus
- Random fun facts / jokes while waiting

## Component Patterns
- Buttons: Large, rounded (16px radius), gradient backgrounds, squish animation on click (scale 0.95), hover glow
- Forms: Rounded inputs with thick colored borders, wiggle animation on focus, fun placeholder text
- Cards/containers: White background, 24px radius, soft shadow, slight random tilt on hover
- Navigation: Clean top bar with bouncing logo, playful hover states

## Layout
- Grid system: Single column centered (max 800px), trending uses 2-col grid
- Responsive strategy: Mobile-first, single column on mobile, graceful degradation of animations

## Animation Budget
- Use CSS animations for micro-interactions (transforms, opacity)
- Use canvas for particle effects (confetti, emoji rain)
- Respect prefers-reduced-motion media query — disable particle effects and reduce animations
