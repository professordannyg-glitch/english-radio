import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { serverEnv } from "@/lib/env";
import { verifyPassword } from "@/lib/password";

// Single admin, from the environment. JWT sessions, no adapter.
export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [
    Credentials({
      credentials: { email: { type: "email" }, password: { type: "password" } },
      async authorize(credentials) {
        const email = typeof credentials?.email === "string" ? credentials.email.trim().toLowerCase() : "";
        const password = typeof credentials?.password === "string" ? credentials.password : "";
        if (!email || !password) return null;
        // Straight from the environment, so the owner can sign in even while no database answers.
        if (email !== serverEnv.adminEmail().trim().toLowerCase()) return null;
        if (!(await verifyPassword(password, serverEnv.adminPasswordHash().trim()))) return null;
        return { id: "admin", email };
      },
    }),
  ],
});

/** Throws unless an admin session exists. Every studio server action and API route calls this. */
export async function requireAdmin() {
  const session = await auth();
  if (!session?.user) throw new Error("Unauthorized");
  return session;
}
