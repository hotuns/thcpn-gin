import { createContext } from "react";
import type { AdminUser, User } from "@thcpn/api";

export type AuthContextValue = {
  user: User | null;
  loading: boolean;
  signIn: (tokens: { access_token: string; refresh_token: string; user: User }) => void;
  refreshUser: () => Promise<void>;
  signOut: () => Promise<void>;
};

export const AuthContext = createContext<AuthContextValue | null>(null);

export type AdminAuthContextValue = {
  admin: AdminUser | null;
  loading: boolean;
  signIn: (tokens: { access_token: string; refresh_token: string; admin: AdminUser }) => void;
  signOut: () => Promise<void>;
  refreshAdmin: () => Promise<void>;
};

export const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);
