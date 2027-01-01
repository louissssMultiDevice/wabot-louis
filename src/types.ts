export interface OwnerRecord {
  name: string;
  number: string;
  status: string;
  role: string;
  protected?: boolean;
  addedBy?: string;
  addedAt?: string;
}

export interface ProductRecord {
  id: string;
  name: string;
  category: string;
  price: number;
  discountPercent: number;
  stock: number;
  description: string;
  active: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderRecord {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  discountAmount: number;
  voucherCode: string | null;
  finalAmount: number;
  customerNumber: string;
  customerName: string;
  notes: string;
  status: string;
  paymentStatus: string;
  createdAt: string;
  updatedAt: string;
}

export interface TransactionRecord {
  id: string;
  orderId: string;
  productId: string;
  productName: string;
  amount: number;
  method: string;
  gatewayRef: string | null;
  paymentStatus: string;
  verifiedBy: string | null;
  verificationSource: string;
  customerNumber: string;
  customerName: string;
  createdAt: string;
  verifiedAt: string | null;
}

export interface UserRecord {
  number: string;
  name: string;
  bio: string;
  balance: number;
  xp: number;
  level: number;
  commandCount: number;
  gameWins: number;
  promoOptIn: boolean;
  joinedAt: string;
  lastSeen: string;
}

export interface GroupRecord {
  id: string;
  name: string;
  welcome: boolean;
  goodbye?: boolean;
  botEnabled?: boolean;
  antilink: boolean;
  antispam: boolean;
  muted: boolean;
  createdAt: string;
}

export interface PremiumRecord {
  number: string;
  name: string;
  plan: string;
  addedBy: string;
  addedAt: string;
  expiresAt: string;
}

export interface PromotionRecord {
  id: string;
  title: string;
  description: string;
  productId: string | null;
  discountPercent: number;
  active: boolean;
  createdAt: string;
}

export interface VoucherRecord {
  code: string;
  type: 'percent' | 'fixed';
  value: number;
  minPurchase: number;
  maxDiscount: number | null;
  maxUsage: number;
  usedCount: number;
  active: boolean;
  expiresAt: string;
}

export interface FaqRule {
  id: string;
  question: string;
  answer: string;
  keywords: string[];
  matchMode?: 'contains' | 'exact';
  enabled?: boolean;
  updatedAt?: string;
}

export interface PluginRecord {
  name: string;
  key: string;
  description: string;
  command: string[];
  alias: string[];
  category: string;
  permission: string;
  commandPermissions?: Record<string, string>;
  enabled: boolean;
  protected: boolean;
  relativePath: string;
  loadedAt: string;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: string;
  scope: string;
  message: string;
}

export interface QrisRecord {
  id: string;
  name: string;
  description: string;
  imageFile: string | null;
  imageUrl: string | null;
  previewUrl: string | null;
  mimeType: string;
  isPrimary: boolean;
  addedBy: string;
  createdAt: string;
}

export interface AiSettings {
  enabled: boolean;
  displayName: string;
  model: 'gemini-helium' | 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';
  thinkingLevel: 'minimal' | 'low' | 'medium' | 'high';
  personaPreset: 'friendly' | 'professional' | 'concise' | 'custom';
  systemInstruction: string;
  totalRequests: number;
  lastUsedAt: string | null;
  lastModel: string | null;
  lastLatencyMs: number | null;
  lastStatus: string | null;
  updatedAt: string | null;
}

export interface BotState {
  identity: {
    botName: string;
    tagline: string;
    version: string;
    owner: OwnerRecord;
    business: {
      storeName: string;
      currency: string;
      supportHours: string;
      paymentNote: string;
      officialGateways: string[];
    };
  };
  botSettings: {
    prefix: string;
    mode: 'public' | 'self';
    autoRead: boolean;
    autoReplyFaq: boolean;
    antiSpam: boolean;
    ambientMode?: boolean;
    autoVnSummary?: boolean;
    voicePersona?: string;
    handleSelfMessages?: boolean;
    stickerPackname?: string;
    stickerAuthor?: string;
    pairingNumber?: string;
    welcomeMessage: string;
    ai?: AiSettings;
    disabledPlugins: string[];
    bannedNumbers: string[];
    stats?: {
      totalCommands: number;
      startedAt: string;
    };
  };
  summary: {
    totalProducts: number;
    totalOrders: number;
    pendingOrders: number;
    verifiedRevenue: number;
    totalTransactions: number;
    paidTransactions: number;
    totalUsers: number;
    totalGroups: number;
    totalOwners: number;
    totalPremium: number;
    activePlugins: number;
    totalPlugins: number;
    totalCommands: number;
    aiConfigured: boolean;
    paymentGatewayConfigured: boolean;
  };
  data: {
    products: ProductRecord[];
    orders: OrderRecord[];
    transactions: TransactionRecord[];
    users: UserRecord[];
    groups: GroupRecord[];
    owners: OwnerRecord[];
    premium: PremiumRecord[];
    reminders: Array<{
      id: string;
      userNumber: string;
      message: string;
      dueAt: string;
      status: string;
    }>;
    promotions: PromotionRecord[];
    vouchers: VoucherRecord[];
    faq: FaqRule[];
    qris: QrisRecord[];
    plugins: PluginRecord[];
    logs: LogEntry[];
  };
}

export interface WhatsAppStatus {
  status: 'idle' | 'connecting' | 'qr' | 'pairing' | 'open' | 'closed' | 'logged_out' | 'error';
  qr: string | null;
  qrDataUrl: string | null;
  pairingCode: string | null;
  pairingNumber: string | null;
  method: 'qr' | 'pairing' | null;
  lastError: string | null;
  connectedUser: { id: string; phone: string; name: string } | null;
  connectedAt: string | null;
  hasSavedSession: boolean;
  reconnectAttempts: number;
  updatedAt: string;
  uptimeSec: number;
  memoryMb: number;
  nodeVersion: string;
}

export type NavSection =
  | 'overview'
  | 'whatsapp'
  | 'terminal'
  | 'panel'
  | 'business'
  | 'plugins'
  | 'access'
  | 'settings'
  | 'files'
  | 'preview'
  | 'features'
  | 'signature';

export interface PanelUser {
  idUser: string;
  idAdmin: string | null;
  username: string;
  email: string;
  name: string;
  role: 'admin' | 'user';
  status: 'active' | 'suspended';
  usesDefaultPassword?: boolean;
  notes?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PanelConsoleLog {
  ts: string;
  level: 'info' | 'ok' | 'warn' | 'err' | 'cmd';
  message: string;
}

export interface PanelPlanPreset {
  label: string;
  ramMb: number;
  cpuPercent: number;
  diskMb: number;
  priceMonthly: number;
}

export interface PanelServer {
  idPanel: string;
  name: string;
  description: string;
  ownerUserId: string;
  ownerName: string;
  ownerEmail: string;
  ownerUsername: string;
  status: 'offline' | 'running' | 'suspended';
  botMode: 'neara' | 'custom';
  specs: {
    ramMb: number;
    cpuPercent: number;
    diskMb: number;
    planLabel: string;
    node: string;
    location: string;
    egg: string;
  };
  startupCmd: string;
  entryFile: string;
  envVars: Record<string, string>;
  priceMonthly: number;
  expiresAt: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  lastStartedAt: string | null;
  consoleLogs: PanelConsoleLog[];
  metrics: {
    ramUsedMb: number;
    ramMaxMb: number;
    cpuUsedPercent: number;
    cpuMaxPercent: number;
    diskUsedMb: number;
    diskUsedBytes: number;
    diskMaxMb: number;
    uptimeSec: number;
  };
}

export interface PanelFileEntry {
  name: string;
  path: string;
  type: 'dir' | 'file';
  size: number;
  updatedAt: string | null;
}

export interface PanelSummary {
  totalServers: number;
  runningServers: number;
  suspendedServers?: number;
  totalUsers?: number;
  totalAdmins?: number;
  estimatedMonthlyRevenue?: number;
}

export interface MemoryRecord {
  id: string;
  scope: string;
  scopeType: 'user' | 'group';
  content: string;
  tag: string;
  source: string;
  authorNumber: string;
  authorName: string;
  createdAt: string;
  updatedAt: string;
}

export interface WebSessionRecord {
  id: string;
  type: 'splitbill' | 'bracket' | 'collab' | 'game' | 'sidang' | 'listening' | 'tarot';
  gameType?: string;
  title: string;
  chatId: string;
  createdBy: string;
  creatorNumber: string;
  status: 'open' | 'closed';
  state: Record<string, any>;
  lastUpdatedBy: string;
  createdAt: string;
  updatedAt: string;
  syncedToWaAt: string | null;
}

export interface SignatureOverview {
  settings: {
    ambientMode: boolean;
    autoVnSummary: boolean;
    voicePersona: string;
  };
  voices: string[];
  aiConfigured: boolean;
  memories: MemoryRecord[];
  sessions: WebSessionRecord[];
}
