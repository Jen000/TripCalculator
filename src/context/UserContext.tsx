import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { apiJson } from "../api/client";
import { identify } from "../analytics";

type UserProfile = {
  userSub: string;
  firstName: string | null;
};

type UserContextValue = {
  profile: UserProfile | null;
  loadingProfile: boolean;
  saveFirstName: (firstName: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
};

const UserContext = createContext<UserContextValue | null>(null);

export function UserProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);

  const refreshProfile = useCallback(async () => {
    setLoadingProfile(true);
    try {
      const data = await apiJson<UserProfile>("/users/me");
      setProfile(data);
      if (data?.userSub) identify(data.userSub, { firstName: data.firstName });
    } catch (err) {
      console.error("Failed to load profile:", err);
      setProfile(null);
    } finally {
      setLoadingProfile(false);
    }
  }, []);

  const saveFirstName = useCallback(async (firstName: string) => {
    const data = await apiJson<UserProfile>("/users/me", {
      method: "PUT",
      body: JSON.stringify({ firstName }),
    });
    setProfile({ userSub: data.userSub, firstName: data.firstName });
  }, []);

  useEffect(() => {
    // Fetch-on-mount: the state updates happen after the request settles.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refreshProfile();
  }, [refreshProfile]);

  const value = useMemo(
    () => ({ profile, loadingProfile, saveFirstName, refreshProfile }),
    [profile, loadingProfile, saveFirstName, refreshProfile]
  );

  return <UserContext.Provider value={value}>{children}</UserContext.Provider>;
}

export function useUser() {
  const ctx = useContext(UserContext);
  if (!ctx) throw new Error("useUser must be used within UserProvider");
  return ctx;
}
