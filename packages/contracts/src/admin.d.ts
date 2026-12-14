export interface StaticPage {
    id: number;
    title: string;
    slug: string;
    content: string;
    metaDescription: string;
    isPublished: boolean;
    showInFooter: boolean;
    order: number;
    createdDate: string;
    updatedDate: string;
}

export interface StaticPages {
    pages: StaticPage[];
}

export interface Notice {
    id: number;
    title: string;
    url: string;
    isActive: boolean;
    createdDate: string;
    updatedDate: string;
}

export interface Notices {
    notices: Notice[];
}

export interface SocialAuthProvider {
    key: string;
    name: string;
    isEnabled: boolean;
    clientId: string;
    hasClientSecret: boolean;
}

export interface SiteSettings {
    siteName: string;
    siteDescription: string;
    logoSvgUrl: string;
    logoSvgDarkUrl: string;
    iconSvgUrl: string;
    iconSvgDarkUrl: string;
    faviconUrl: string;
    iconPngUrls: Record<string, string>;
    hasCustomLogo: boolean;
    hasCustomLogoDark: boolean;
    hasCustomIcon: boolean;
    hasCustomIconDark: boolean;
    headerScript: string;
    footerScript: string;
    canManageScripts: boolean;
    seoEnabled: boolean;
    robotsTxtExtraRules: string;
    robotsTxtDefault: string;
    aeoEnabled: boolean;
    updatedDate: string;
}

export interface LoginSettings {
    passwordSignupEnabled: boolean;
    welcomeNotificationMessage: string;
    welcomeNotificationUrl: string;
    accountDeletionRedirectUrl: string;
    hcaptchaEnabled: boolean;
    hcaptchaSiteKey: string;
    hcaptchaHasSecretKey: boolean;
    updatedDate: string;
    socialAuthProviders: SocialAuthProvider[];
}

export type TelegramConnectionState =
    | 'disabled'
    | 'connected'
    | 'not_connected'
    | 'invalid_token'
    | 'rejected'
    | 'delivery_failed'
    | 'unreachable';

export interface IntegrationSettings {
    telegramEnabled: boolean;
    telegramBotUsername: string;
    telegramHasBotToken: boolean;
    updatedDate: string;
    telegramConnection: { state: TelegramConnectionState; detail: string };
}

export type ManagedUserRole = 'READER' | 'EDITOR';

export interface ManagedUser {
    id: number;
    username: string;
    name: string;
    email: string;
    role: ManagedUserRole;
    isActive: boolean;
    isStaff: boolean;
    isSuperuser: boolean;
    hasTwoFactor: boolean;
    canChangeRole: boolean;
    canChangeStatus: boolean;
    canDelete: boolean;
    canResetPassword: boolean;
    canResetTwoFactor: boolean;
    postCount: number;
    dateJoined: string | null;
    lastLogin: string | null;
}

export interface Pagination {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrevious: boolean;
}

export interface ManagedUsersStats {
    total: number;
    editors: number;
    readers: number;
    admins: number;
}

export interface ManagedUsers {
    users: ManagedUser[];
    pagination: Pagination;
    stats: ManagedUsersStats;
}

export type ModeratedPostStatus = 'public' | 'hidden' | 'trash';

export interface ModeratedPost {
    id: number;
    title: string;
    path: string;
    author: string;
    authorActive: boolean;
    status: ModeratedPostStatus;
    commentCount: number;
    likeCount: number;
    publishedDate: string | null;
    deletedDate: string | null;
}

export interface ModeratedPosts {
    posts: ModeratedPost[];
    pagination: Pagination;
}

export interface ModeratedComment {
    id: number;
    excerpt: string;
    author: string;
    isReply: boolean;
    isEdited: boolean;
    postTitle: string;
    postPath: string;
    createdDate: string | null;
}

export interface ModeratedComments {
    comments: ModeratedComment[];
    pagination: Pagination;
}

export interface AuthorInvite {
    id: number;
    code: string;
    note: string;
    signupUrl: string;
    isActive: boolean;
    isClaimed: boolean;
    createdBy: string;
    claimedBy: string;
    createdDate: string | null;
    claimedDate: string | null;
}

export interface AuthorInvites {
    invites: AuthorInvite[];
}
