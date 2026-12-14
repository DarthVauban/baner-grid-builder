export type SupportConversationStatus = 'NEW' | 'OPEN' | 'WAITING_CUSTOMER' | 'RESOLVED' | 'CLOSED';
export type SupportMessageSender = 'visitor' | 'operator' | 'system';
export type SupportWorkingDayKey = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday' | 'saturday' | 'sunday';

export interface SupportWorkingDay {
  enabled: boolean;
  start: string;
  end: string;
}

export type SupportWorkingHoursSchedule = Record<SupportWorkingDayKey, SupportWorkingDay>;

export interface SupportAvailabilityQuestion {
  id: string;
  prompt: string;
  mode: 'single' | 'multiple';
  options: { id: string; label: string }[];
}

export interface SupportAvailabilitySurvey {
  version: string;
  questions: SupportAvailabilityQuestion[];
}

export interface SupportAvailabilityProduct {
  url: string;
  title: string;
  article: string;
}

export interface SupportAvailabilityAnswer {
  questionId: string;
  optionIds: string[];
  customAnswer: string;
}

export interface SupportAvailabilitySurveyCard {
  product: SupportAvailabilityProduct;
  answers: { question: string; selections: string[]; customAnswer: string }[];
}

export interface SupportProductCard {
  id: string;
  productId: string;
  modificationId: string | null;
  title: string;
  sku: string;
  brand: string;
  price: string;
  oldPrice: string;
  currency: string;
  availability: string;
  visible: boolean;
  active: boolean;
  imageUrl: string;
  url: string;
  source: 'message' | 'page';
}

export interface SupportChatSettings {
  id: string;
  publicId: string;
  name: string;
  operatorDisplayName: string | null;
  availabilitySurvey?: SupportAvailabilitySurvey;
  enabled: boolean;
  allowedOrigins: string[];
  accentColor: string;
  welcomeText: string;
  autoReplyText: string;
  contactFormEnabled: boolean;
  contactFormPrompt: string;
  workingHoursEnabled: boolean;
  workingHoursTimezone: string;
  workingHoursSchedule: SupportWorkingHoursSchedule;
  offlineReplyText: string;
  isWithinWorkingHours: boolean;
  updatedAt: string;
}

export interface SupportVisitor {
  id: string;
  name: string;
  email: string;
  phone: string;
  firstPageUrl: string;
  lastPageUrl: string;
  lastPageTitle: string;
  sessionRevokedAt?: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export interface SupportCustomerInput {
  name: string;
  email: string;
  phone: string;
}

export interface SupportMessage {
  id: string;
  conversationId: string;
  senderType: SupportMessageSender;
  senderUserId: string | null;
  senderName: string;
  body: string;
  clientMessageId?: string | null;
  sequence?: string | null;
  productCards: SupportProductCard[];
  availabilitySurvey?: SupportAvailabilitySurveyCard;
  createdAt: string;
}

export interface SupportPublicConversation {
  id: string;
  status: SupportConversationStatus;
  messages: SupportMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface SupportPublicSession {
  token?: string;
  settings: SupportChatSettings;
  visitor: SupportVisitor;
  conversation: SupportPublicConversation | null;
}

export interface SupportConversation {
  id: string;
  status: SupportConversationStatus;
  assignedUser: { id: string; name: string } | null;
  visitor: SupportVisitor;
  lastMessage: { body: string; senderType: SupportMessageSender; createdAt: string } | null;
  unreadCount: number;
  firstResponseAt: string | null;
  createdAt: string;
  updatedAt: string;
  readState?: { scope: 'team'; lastReadMessageId: string | null; lastReadSequence: string };
}

export interface SupportNotificationPreference {
  enabled: boolean;
  configured: boolean;
  version: number;
  updatedAt: string | null;
}

export interface SupportMessagePage {
  items: SupportMessage[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface SupportConversationDetail {
  conversation: SupportConversation;
  messages: SupportMessage[];
  olderCursor?: string | null;
  hasMore?: boolean;
}

export interface SupportChatSettingsInput {
  name: string;
  operatorDisplayName: string | null;
  availabilitySurveyQuestions?: SupportAvailabilityQuestion[];
  enabled: boolean;
  allowedOrigins: string[];
  accentColor: string;
  welcomeText: string;
  autoReplyText: string;
  contactFormEnabled: boolean;
  contactFormPrompt: string;
  workingHoursEnabled: boolean;
  workingHoursTimezone: string;
  workingHoursSchedule: SupportWorkingHoursSchedule;
  offlineReplyText: string;
}
