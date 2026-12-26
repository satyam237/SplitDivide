import { describe, expect, it } from 'vitest';
import type { Conversation, StoredMessage } from '../contracts/messaging';
import { generateDevice, openMessages, sealMessage } from './device-chat';

async function setup() {
  const [alice, laptop, bob, phone] = await Promise.all(Array.from({ length: 4 }, generateDevice));
  const aliceView: Conversation = {
    selfId: crypto.randomUUID(), peerId: crypto.randomUUID(),
    ownDevices: [alice.device, laptop.device], peerDevices: [bob.device, phone.device], messages: [],
  };
  const bobView: Conversation = {
    selfId: aliceView.peerId, peerId: aliceView.selfId,
    ownDevices: aliceView.peerDevices, peerDevices: aliceView.ownDevices, messages: [],
  };
  async function deliver(sender: typeof alice, view: Conversation, text: string) {
    const packet = await sealMessage(sender, view, text);
    const message: StoredMessage = { ...packet, senderId: view.selfId, sentAt: new Date().toISOString() };
    aliceView.messages.push(message);
    bobView.messages.push(message);
    return message;
  }
  return { alice, laptop, bob, phone, aliceView, bobView, deliver };
}

describe('shared device messages', () => {
  it('uses nonextractable private keys and delivers both directions to all four devices', async () => {
    const { alice, laptop, bob, phone, aliceView, bobView, deliver } = await setup();
    expect(alice.privateKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('jwk', alice.privateKey)).rejects.toThrow();
    expect(alice.device.publicKey).not.toHaveProperty('d');
    const stored = await deliver(alice, aliceView, 'Everyone at the boat by 7');
    await deliver(phone, bobView, 'I will be there');
    expect(JSON.stringify(stored)).not.toContain('boat');
    expect(new Set(stored.copies.map(copy => copy.ciphertext)).size).toBe(4);
    for (const device of [alice, laptop, bob, phone]) {
      const view = [alice, laptop].includes(device) ? aliceView : bobView;
      const messages = await openMessages(device, view);
      expect(messages.map(message => message.text)).toEqual(['Everyone at the boat by 7', 'I will be there']);
      expect(messages.map(message => message.mine)).toEqual([view === aliceView, view === bobView]);
    }
  });

  it('rejects substituted identity, message ID and ciphertext without losing valid neighbors', async () => {
    const { alice, bob, aliceView, bobView, deliver } = await setup();
    const first = await deliver(alice, aliceView, 'Hello Bob');
    const second = await deliver(alice, aliceView, 'Second');
    const third = await deliver(alice, aliceView, 'Third');
    await deliver(alice, aliceView, 'Fourth');
    first.senderId = crypto.randomUUID();
    second.id = crypto.randomUUID();
    third.copies.find(copy => copy.deviceId === bob.device.id)!.ciphertext = 'AAAA';
    expect((await openMessages(bob, bobView)).map(row => row.text)).toEqual([null, null, null, 'Fourth']);
    const moved = { ...aliceView, peerId: crypto.randomUUID() };
    expect((await openMessages(alice, moved)).at(-1)?.text).toBeNull();
  });

  it('keeps pre-registration history unreadable on a new device and prevents empty or misdirected sends', async () => {
    const { alice, aliceView, bobView, deliver } = await setup();
    await deliver(alice, aliceView, 'Older history');
    const fresh = await generateDevice();
    bobView.ownDevices.push(fresh.device);
    expect((await openMessages(fresh, bobView))[0].text).toBeNull();
    await expect(sealMessage(fresh, aliceView, 'Spoof')).rejects.toThrow();
    await expect(sealMessage(alice, { ...aliceView, peerDevices: [] }, 'No peer')).rejects.toThrow();
    await expect(sealMessage(alice, aliceView, '  ')).rejects.toThrow();
    await expect(sealMessage(alice, aliceView, 'x'.repeat(2001))).rejects.toThrow();
  });
});
