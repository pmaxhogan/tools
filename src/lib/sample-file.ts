import { toast } from "@/lib/toast";

/**
 * Fetch one of the bundled sample files under /samples/ as a `File`, so a
 * panel's "Load sample" button can hand it to the same handler a dropped file
 * reaches. The samples are static assets of this site (a same-origin request,
 * never a third-party one).
 *
 * Returns null when the fetch fails, having already told the visitor with a
 * toast, so a caller only has to handle the success case. Touches fetch and
 * the toast store, so only components may import it, never tool logic.
 */
export async function fetchSampleFile(name: string, type: string): Promise<File | null> {
  try {
    const response = await fetch(`/samples/${name}`);
    if (!response.ok) throw new Error(String(response.status));
    const blob = await response.blob();
    return new File([blob], name, { type });
  } catch {
    toast({
      title: "Could not load the sample file",
      description: "Try again, or choose a file of your own.",
      variant: "error",
    });
    return null;
  }
}
