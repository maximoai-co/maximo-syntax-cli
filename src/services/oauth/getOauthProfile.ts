import axios from "axios";
import { getOauthConfig } from "../../constants/oauth.js";
import { logError } from "../../utils/log.js";
import type { OAuthProfileResponse } from "./types.js";

export async function getOauthProfileFromOauthToken(
  accessToken: string
): Promise<OAuthProfileResponse | undefined> {
  const endpoint = getOauthConfig().PROFILE_URL;
  try {
    const response = await axios.get<OAuthProfileResponse>(endpoint, {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 10_000,
    });
    return response.data;
  } catch (error) {
    logError(error as Error);
  }
}
