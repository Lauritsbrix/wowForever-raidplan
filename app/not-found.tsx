import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyStateCard } from "@/components/ui/states";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="w-full max-w-md">
        <EmptyStateCard
          icon={<ShieldAlert className="h-5 w-5 text-[#ff9f0a]" />}
          title="Page not found"
          description="This guild or page does not exist, or you do not have access to view it."
          action={
            <Button asChild>
              <Link href="/guilds">Go to your guilds</Link>
            </Button>
          }
        />
      </div>
    </main>
  );
}
