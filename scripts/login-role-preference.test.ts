import { describe, expect, test } from "bun:test";
import { LOGIN_ROLE_PREFERENCE_KEY, preferredLoginRole, readLoginRolePreference, rememberLoginRole } from "../src/lib/login-role-preference";

describe("login menu preference", () => {
  test("first visits default to Driver", () => {
    expect(preferredLoginRole(null)).toBe("driver");
  });
  test("return visits restore each last selected role", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
    };
    for (const role of ["team", "partner", "driver"] as const) {
      rememberLoginRole(storage, role);
      expect(values.get(LOGIN_ROLE_PREFERENCE_KEY)).toBe(role);
      expect(readLoginRolePreference(storage)).toBe(role);
    }
  });
  test("explicit destination links take priority over remembered choices", () => {
    expect(preferredLoginRole("team", "driver")).toBe("driver");
    expect(preferredLoginRole("driver", "partner")).toBe("partner");
  });
  test("invalid or blocked storage falls back without blocking sign-in", () => {
    expect(preferredLoginRole("admin")).toBe("driver");
    expect(readLoginRolePreference({ getItem: () => { throw new Error("Blocked"); } })).toBe("driver");
    expect(() => rememberLoginRole({ setItem: () => { throw new Error("Blocked"); } }, "team")).not.toThrow();
  });
});