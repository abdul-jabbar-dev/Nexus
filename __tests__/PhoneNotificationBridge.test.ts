import {
  formatPhoneNotification,
  formatPhoneNotificationContent,
} from '../src/native/PhoneNotificationBridge';

describe('phone notification formatting', () => {
  it('formats the app label with concise notification content', () => {
    expect(formatPhoneNotification({
      appLabel: 'Messages',
      title: 'Alex',
      text: 'On my way',
    })).toBe('Messages: Alex: On my way');
  });

  it('uses notification text when the title is empty and trims to the device limit', () => {
    expect(formatPhoneNotification({
      appLabel: 'Mail',
      title: '',
      text: '  New message  ',
    })).toBe('Mail: New message');
    expect(formatPhoneNotification({
      appLabel: 'A'.repeat(80),
      title: 'B'.repeat(80),
      text: '',
    })).toHaveLength(64);
  });

  it('drops empty notification content', () => {
    expect(formatPhoneNotification({ appLabel: 'Mail', title: '', text: ' ' })).toBe('');
  });

  it('returns structured source and body fields for separate device display areas', () => {
    expect(formatPhoneNotificationContent({
      source: 'WhatsApp',
      body: 'Alex: Are we still meeting?',
    })).toEqual({
      source: 'WhatsApp',
      body: 'Alex: Are we still meeting?',
      text: 'WhatsApp: Alex: Are we still meeting?',
    });
    const formatted = formatPhoneNotificationContent({
      source: 'S'.repeat(40),
      body: 'B'.repeat(120),
    });
    expect(formatted?.source).toBe('S'.repeat(24));
    expect(formatted?.body).toBe('B'.repeat(96));
    expect(formatted?.text).toHaveLength(64);
  });
});
