interface ShareCardProps {
  emojiCode: string
  clickCount: number
  onClose: () => void
}

export default function ShareCard({ emojiCode, clickCount, onClose }: ShareCardProps) {
  return (
    <div className="share-card-overlay" onClick={onClose}>
      <div className="share-card" onClick={(e) => e.stopPropagation()}>
        <div className="share-card-inner">
          <button className="share-card-close" onClick={onClose}>
            &times;
          </button>
          <div className="share-card-emoji">{emojiCode}</div>
          <div className="share-card-clicks">
            {clickCount} click{clickCount !== 1 ? 's' : ''}
          </div>
          <div className="share-card-branding">Made with Emojink</div>
        </div>
      </div>
    </div>
  )
}
