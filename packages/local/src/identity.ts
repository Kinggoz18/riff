import { SINGLE_USER, type Identity, type User } from "@riff/core";

/** Fixed single-user identity: the free app's one person, with no sign-in. */
export class LocalIdentity implements Identity {
  async currentUser(): Promise<User> {
    return SINGLE_USER;
  }
}
