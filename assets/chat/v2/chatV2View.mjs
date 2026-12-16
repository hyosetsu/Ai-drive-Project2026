const element = id => document.getElementById(id);
const date = new Intl.DateTimeFormat('ja-JP', { timeStyle: 'medium' });

export function createChatView(actions) {
  const rooms = element('rooms');
  const forms = ['create', 'join', 'send'];
  for (const id of forms) {
    element(id).addEventListener('submit', event => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = Object.fromEntries(new FormData(form));
      if (form.elements.password) form.elements.password.value = '';
      actions[id](data);
    });
  }
  for (const id of ['refresh', 'leave', 'history', 'recover']) {
    element(id).addEventListener('click', actions[id]);
  }

  return {
    notice(text) {
      const node = element('notice');
      node.textContent = text;
      node.hidden = !text;
    },
    rooms(items, selected, error) {
      const focused = document.activeElement?.dataset.roomId;
      rooms.replaceChildren(...items.map(room => {
        const row = document.createElement('li');
        const detail = document.createElement('span');
        detail.textContent = `${room.name}　${date.format(new Date(room.endsAt))}まで　${room.usedSeats}/5席`;
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.roomId = room.id;
        button.textContent = '選択';
        button.setAttribute('aria-label', room.name + 'を選択');
        button.addEventListener('click', () => actions.select(room));
        row.append(detail, button);
        return row;
      }));
      if (focused) [...rooms.querySelectorAll('button')].find(button => button.dataset.roomId === focused)?.focus();
      const status = element('rooms-status');
      status.textContent = error || (items.length ? '' : '開催中のルームはありません。');
      status.hidden = !status.textContent;
      element('join').hidden = !selected;
      element('selected-room').textContent = selected?.name ?? '';
    },
    focusPassword() { element('join').elements.password.focus(); },
    layout(inRoom, name, canOperate, busy, canRecover) {
      element('lobby').hidden = inRoom;
      const conversation = element('conversation');
      const entering = conversation.hidden && inRoom;
      conversation.hidden = !inRoom;
      element('room-heading').textContent = name || 'ルーム';
      if (entering) element('room-heading').focus();
      for (const id of forms) {
        element(id).querySelector('button').disabled = busy || (id === 'send' && !canOperate);
      }
      element('send').elements.body.readOnly = busy;
      for (const id of ['leave', 'history']) element(id).disabled = busy || !canOperate;
      element('recover').hidden = !canRecover;
      element('recover').disabled = busy;
    },
    clock(seconds) { element('remaining').textContent = seconds === undefined ? '' : `残り ${seconds} 秒`; },
    messages(entries) {
      const list = element('messages');
      const follow = list.scrollHeight - list.scrollTop - list.clientHeight < 35;
      const sorted = [...entries].sort((a, b) => BigInt(a.seq) < BigInt(b.seq) ? -1 : a.seq === b.seq ? 0 : 1);
      list.replaceChildren(...sorted.map(message => {
        const row = document.createElement('li');
        const label = document.createElement('small');
        label.textContent = `席 ${message.senderSlot}　${date.format(new Date(message.createdAt))}`;
        const body = document.createElement('p');
        body.textContent = message.body;
        row.append(label, body);
        return row;
      }));
      if (follow) list.scrollTop = list.scrollHeight;
    },
    clearDraft() { element('send').elements.body.value = ''; },
    clearSelection() { element('join').elements.password.value = ''; },
  };
}
