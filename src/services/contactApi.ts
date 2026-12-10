import { ApiError, apiRequest } from "../config/api";

export type ContactMessage = { name: string; email: string; message: string };

export const CONTACT_SENT_MESSAGE = "Message sent. We'll get back to you soon.";

/**
 * Send feedback / a support message (footer "Send feedback", Settings, landing page).
 * Resolves only when the server confirms it was sent. Failures are rethrown with a message that is
 * safe to show as-is: the server's own plain-language reason, or a friendly "couldn't reach us" line
 * instead of the raw network error (which names URLs and settings).
 */
export const sendContactMessage = async (input: ContactMessage): Promise<void> => {
  try {
    await apiRequest<{ message: string }>("/contact", {
      method: "POST",
      body: JSON.stringify({
        name: input.name.trim(),
        email: input.email.trim(),
        message: input.message.trim(),
      }),
    });
  } catch (err) {
    if (err instanceof ApiError && err.message) throw new Error(err.message);
    throw new Error(
      "We couldn't reach Stock Stay to send your message. Please check your internet connection and try again."
    );
  }
};
