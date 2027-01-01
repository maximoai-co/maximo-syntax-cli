/** Maximo account records returned by /syntax/auth/oauth. */
export type SubscriptionType = "plus" | "prime" | "pro" | "max" | "team" | "enterprise";
export type RateLimitTier = string;
export type BillingType = string;

export interface OAuthProfileResponse {
  account: {
    uuid: string;
    email: string;
    display_name?: string | null;
    username?: string | null;
    profile_photo_url?: string | null;
    created_at?: string;
  };
  organization: {
    uuid: string;
    organization_type: string | null;
    rate_limit_tier: RateLimitTier | null;
    has_extra_usage_enabled: boolean;
    billing_type: BillingType | null;
    subscription_created_at?: string | null;
  };
}

export interface OAuthTokenExchangeResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope?: string;
  account?: { uuid: string; email_address: string };
  organization?: { uuid: string };
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number | null;
  scopes: string[];
  subscriptionType: SubscriptionType | null;
  rateLimitTier: RateLimitTier | null;
  profile?: OAuthProfileResponse;
  tokenAccount?: { uuid: string; emailAddress: string; organizationUuid?: string };
}

export interface UserRolesResponse {
  organization_role: string;
  workspace_role: string;
  organization_name: string | null;
}
