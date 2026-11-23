import "server-only";
import { z } from "zod";

export const credentialFields = {
  name: z.string().trim().min(1, "Enter your name.").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(160),
  password: z.string().min(8, "Use at least 8 characters for the password.").max(200)
};
