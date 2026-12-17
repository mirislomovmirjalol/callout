// More tab: what is not needed mid-round. Chat (with its unread count), Audio, and the way out to the normal app.
import { Filled, Icon } from './icons'
import { select } from '@/lib/haptics'
import { stayInNormalApp } from '@/lib/deck-optout'

export function MorePanel({ unread, onOpen }: { unread: number; onOpen: (tab: 'chat' | 'audio') => void }) {
  return (
    <div className="scroll more">
      <h1 className="h1">More</h1>
      <div className="stack">
        <button type="button" className="row" onClick={() => { select(); onOpen('chat') }}>
          <Filled name="chat" size={24} />
          <span className="tx">
            Chat
            <small>{unread > 0 ? `${unread} new ${unread === 1 ? 'message' : 'messages'}` : 'Message the room'}</small>
          </span>
          {unread > 0 && <span className="cnt2">{unread > 9 ? '9+' : unread}</span>}
          <Icon name="chevr" size={20} />
        </button>
        <button type="button" className="row" onClick={() => { select(); onOpen('audio') }}>
          <Filled name="audio" size={24} />
          <span className="tx">
            Audio
            <small>Mic, talk mode, noise, each person's volume</small>
          </span>
          <Icon name="chevr" size={20} />
        </button>
        <a className="row" href="/" onClick={() => stayInNormalApp()}>
          <Icon name="phone" size={24} />
          <span className="tx">
            Use as a normal app
            <small>Open the full Callout on this device</small>
          </span>
          <Icon name="chevr" size={20} />
        </a>
      </div>
    </div>
  )
}
