import type { SdkContext } from './render.js';
import type { AuthNamespace, AuthRequestOptions, Identity } from './types.js';

/**
 * Implementation of `client.auth.whoami`. Wired by `createAuthNamespace`
 * and not intended for direct caller use.
 *
 * GETs `/v1/me` and returns the identity of the API key as the API sends it.
 */
export async function authWhoami(
	ctx: SdkContext,
	options?: AuthRequestOptions,
): Promise<Identity> {
	const response = await ctx.get('/v1/me', options?.signal);
	return (await ctx.json(response)) as Identity;
}

/**
 * Build the object exposed as `client.auth`. Each method captures the
 * provided `ctx` and forwards to the corresponding free function.
 *
 * @internal
 */
export function createAuthNamespace(ctx: SdkContext): AuthNamespace {
	return {
		whoami: (options) => authWhoami(ctx, options),
	};
}
