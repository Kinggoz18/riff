import type { Identity, User } from "@riff/core";

const LOCAL_USER: User = { id: "local", name: "You" };

/** Fixed single-user identity. */
export class LocalIdentity implements Identity {
  async currentUser(): Promise<User> {
    return LOCAL_USER;
  }
}
