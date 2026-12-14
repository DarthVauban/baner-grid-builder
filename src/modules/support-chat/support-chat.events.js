import { EventEmitter } from 'node:events';

const events = new EventEmitter();
events.setMaxListeners(0);

const operatorChannel = 'support-chat:operators';
const visitorChannel = (visitorId) => `support-chat:visitor:${visitorId}`;
const siteSettingsChannel = (siteId) => `support-chat:settings:${siteId}`;

export function publishSupportChatUpdate(payload) {
  events.emit(operatorChannel, payload);
  if (payload.visitorId) events.emit(visitorChannel(payload.visitorId), payload);
  if (payload.type === 'settings' && payload.siteId) events.emit(siteSettingsChannel(payload.siteId), payload);
}

export function subscribeToSupportOperatorUpdates(listener) {
  events.on(operatorChannel, listener);
  return () => events.off(operatorChannel, listener);
}

export function subscribeToSupportVisitorUpdates(visitorId, siteId, listener) {
  const visitor = visitorChannel(visitorId);
  const settings = siteSettingsChannel(siteId);
  events.on(visitor, listener);
  events.on(settings, listener);
  return () => {
    events.off(visitor, listener);
    events.off(settings, listener);
  };
}
