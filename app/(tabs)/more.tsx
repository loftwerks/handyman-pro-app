import { ScrollView, Text, View, Pressable } from "react-native";
import { useRouter } from "expo-router";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import { useMe, isBusinessAdmin } from "@/lib/phase8";
import { usePendingFollowUpCount } from "@/lib/phase10c";
import { usePendingSocialPostCount } from "@/lib/phase10d";

interface MenuItemProps {
  title: string;
  subtitle?: string;
  icon: "person.fill" | "location.fill" | "creditcard.fill" | "person.2.fill" | "gear" | "wrench.fill" | "calendar" | "person.badge.plus" | "doc.text.fill" | "chart.bar.fill" | "link" | "clock.fill" | "paperplane.fill" | "phone.fill";
  onPress: () => void;
  showBadge?: boolean;
  badgeCount?: number;
}

function MenuItem({ title, subtitle, icon, onPress, showBadge, badgeCount }: MenuItemProps) {
  const colors = useColors();

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
      className="flex-row items-center bg-surface rounded-xl p-4 border border-border mb-3"
    >
      <View className="w-12 h-12 rounded-full bg-primary/10 items-center justify-center mr-4">
        <IconSymbol name={icon} size={24} color={colors.primary} />
      </View>
      <View className="flex-1">
        <Text className="text-base font-semibold text-foreground">{title}</Text>
        {subtitle && <Text className="text-sm text-muted mt-1">{subtitle}</Text>}
      </View>
      <View className="flex-row items-center">
        {badgeCount !== undefined && badgeCount > 0 ? (
          <View className="bg-error rounded-full px-2 py-1 mr-2 min-w-[24px] items-center">
            <Text className="text-xs font-bold text-white">{badgeCount}</Text>
          </View>
        ) : null}
        {showBadge && (
          <View className="w-2 h-2 rounded-full bg-error mr-2" />
        )}
        <IconSymbol name="chevron.right" size={20} color={colors.muted} />
      </View>
    </Pressable>
  );
}

interface MenuSectionProps {
  title: string;
  children: React.ReactNode;
}

function MenuSection({ title, children }: MenuSectionProps) {
  return (
    <View className="mb-6">
      <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 px-1">
        {title}
      </Text>
      {children}
    </View>
  );
}

export default function MoreScreen() {
  const router = useRouter();
  const colors = useColors();
  // Platform console is visible ONLY to platform_admin users — business
  // users must never see this entry point (design §5).
  const { isPlatformAdmin, role } = useMe();
  const showAdminLinks = isBusinessAdmin(role);
  // Phase 10C: pending follow-up approvals badge on the More menu.
  const { count: pendingFollowUpCount } = usePendingFollowUpCount();
  // Phase 10D: scheduled social posts badge on the More menu.
  const { count: pendingSocialPostCount } = usePendingSocialPostCount();

  return (
    <ScreenContainer className="px-4">
      <ScrollView showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View className="pt-4 pb-6">
          <Text className="text-2xl font-bold text-foreground">More</Text>
          <Text className="text-base text-muted mt-1">Manage your business</Text>
        </View>

        {/* Team Management */}
        <MenuSection title="Team">
          <MenuItem
            title="Technicians"
            subtitle="Manage your team members"
            icon="person.fill"
            onPress={() => router.push("/technicians" as any)}
          />
          <MenuItem
            title="Team & Invites"
            subtitle="Roles, invites, deactivation, audit log"
            icon="person.2.fill"
            onPress={() => router.push("/settings/team" as any)}
          />
          <MenuItem
            title="GPS Tracking"
            subtitle="Track technician locations"
            icon="location.fill"
            onPress={() => router.push("/technicians/map" as any)}
          />
          <MenuItem
            title="My Day"
            subtitle="Your jobs scheduled for today"
            icon="calendar"
            onPress={() => router.push("/technician/day" as any)}
          />
        </MenuSection>

        {/* Financial */}
        <MenuSection title="Financial">
          <MenuItem
            title="Estimates"
            subtitle="Create and manage quotes"
            icon="creditcard.fill"
            onPress={() => router.push("/estimates" as any)}
          />
          <MenuItem
            title="Invoices"
            subtitle="Create and manage invoices"
            icon="creditcard.fill"
            onPress={() => router.push("/invoices" as any)}
          />
          <MenuItem
            title="Job documents"
            subtitle="Contracts, change orders, pay apps, material orders"
            icon="doc.text.fill"
            onPress={() => router.push("/job-documents" as any)}
          />
          <MenuItem
            title="Price Book"
            subtitle="Standard prices, labour rates and mark-ups"
            icon="doc.text.fill"
            onPress={() => router.push("/price-book" as any)}
          />
          <MenuItem
            title="Reports"
            subtitle="Revenue, jobs, conversion, balances and more"
            icon="chart.bar.fill"
            onPress={() => router.push("/reports" as any)}
          />
          <MenuItem
            title="Payments"
            subtitle="View payment history"
            icon="creditcard.fill"
            onPress={() => router.push("/payments" as any)}
          />
          <MenuItem
            title="Billing & Plan"
            subtitle="Trial, plans and subscription"
            icon="creditcard.fill"
            onPress={() => router.push("/settings/billing" as any)}
          />
        </MenuSection>

        {/* Customer Portal */}
        <MenuSection title="Customer">
          <MenuItem
            title="Lead Pipeline"
            subtitle="Enquiries from booking and portal requests"
            icon="person.badge.plus"
            onPress={() => router.push("/leads" as any)}
          />
          <MenuItem
            title="Pipeline board"
            subtitle="Leads grouped by stage — bid links and manual advance"
            icon="person.badge.plus"
            onPress={() => router.push("/pipeline" as any)}
          />
          <MenuItem
            title="Instant Quotes"
            subtitle="Review public quote requests"
            icon="doc.text.fill"
            onPress={() => router.push("/instant-quotes" as any)}
          />
          <MenuItem
            title="Bid Board"
            subtitle="Government and GC bid opportunities"
            icon="doc.text.fill"
            onPress={() => router.push("/bid-board" as any)}
          />
          <MenuItem
            title="Company Documents"
            subtitle="Licenses, insurance, W-9s, past projects, references"
            icon="doc.text.fill"
            onPress={() => router.push("/company-docs" as any)}
          />
          <MenuItem
            title="Receptionist"
            subtitle="Phone calls answered by the receptionist"
            icon="phone.fill"
            onPress={() => router.push("/receptionist" as any)}
          />
          <MenuItem
            title="Customer Portal"
            subtitle="Customer self-service"
            icon="person.2.fill"
            onPress={() => router.push("/portal" as any)}
          />
        </MenuSection>

        {/* Phase 9 — automations and campaigns (admin only) */}
        {showAdminLinks ? (
          <MenuSection title="Growth">
            <MenuItem
              title="Automations"
              subtitle="Follow-ups, review requests, win-back"
              icon="clock.fill"
              onPress={() => router.push("/settings/automations" as any)}
            />
            <MenuItem
              title="Campaigns"
              subtitle="Email and SMS campaigns to clients"
              icon="paperplane.fill"
              onPress={() => router.push("/campaigns" as any)}
            />
            <MenuItem
              title="Follow-up approvals"
              subtitle="Approve follow-up messages before anything goes out"
              icon="paperplane.fill"
              badgeCount={pendingFollowUpCount}
              onPress={() => router.push("/follow-up" as any)}
            />
            <MenuItem
              title="Social posts"
              subtitle="Drafts from real jobs — approve before anything is posted"
              icon="doc.text.fill"
              badgeCount={pendingSocialPostCount}
              onPress={() => router.push("/social-posts" as any)}
            />
            <MenuItem
              title="Review replies"
              subtitle="Deterministic reply drafts for Google reviews"
              icon="doc.text.fill"
              onPress={() => router.push("/review-responses" as any)}
            />
            <MenuItem
              title="Document templates"
              subtitle="Body templates for contracts, change orders, pay apps, material orders"
              icon="doc.text.fill"
              onPress={() => router.push("/document-templates" as any)}
            />
            <MenuItem
              title="Nightly summary"
              subtitle="What came in today, and what needs the owner"
              icon="clock.fill"
              onPress={() => router.push("/nightly-summary" as any)}
            />
          </MenuSection>
        ) : null}

        {/* Settings */}
        <MenuSection title="Settings">
          <MenuItem
            title="Business Settings"
            subtitle="Company info, tax rates, hours"
            icon="gear"
            onPress={() => router.push("/settings" as any)}
          />
          <MenuItem
            title="Service Categories"
            subtitle="Manage service types"
            icon="wrench.fill"
            onPress={() => router.push("/settings/categories" as any)}
          />
          <MenuItem
            title="Integrations"
            subtitle="QuickBooks, Calendar, SMS, email, Maps"
            icon="link"
            onPress={() => router.push("/integrations" as any)}
          />
          <MenuItem
            title="Onboarding Checklist"
            subtitle="Finish setting up your business"
            icon="doc.text.fill"
            onPress={() => router.push("/onboarding" as any)}
          />
        </MenuSection>

        {/* Platform console — platform_admin only, never shown to business users. */}
        {isPlatformAdmin ? (
          <MenuSection title="Platform">
            <MenuItem
              title="Platform Console"
              subtitle="All businesses, plans and suspensions"
              icon="chart.bar.fill"
              onPress={() => router.push("/platform" as any)}
            />
          </MenuSection>
        ) : null}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
