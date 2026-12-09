import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "../db"; 
import { admin } from "better-auth/plugins"; 

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "sqlite", 
  }),
  emailAndPassword: {
    enabled: true, 
  },
  baseURL: env.BETTER_AUTH_URL,
  /**
   * F9 multi-tenant: Better Auth **filtra** los campos del usuario que no
   * estén declarados (`parseUserOutput`), así que `session.user.organizationId`
   * llegaba siempre `null` y cualquier intento de filtrar por tenant caía en
   * "sin organización". Hay que declararlo explícitamente.
   *
   * `input: false` → un cliente no puede setearlo en sign-up/update: la
   * organización solo la asigna un admin (o una invitación aceptada).
   */
  user: {
    additionalFields: {
      organizationId: {
        type: "string",
        required: false,
        input: false,
      },
    },
  },
  plugins: [
    admin({
      defaultRole: "driver", 
    }),
  ],
});