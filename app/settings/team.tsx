/**
 * Team management (Phase 8) — route `/settings/team`.
 *
 * From `team.list`: member list with roles, invite form (`team.invite`
 * — the one-time invite link is shown ONCE, right after inviting, and
 * never stored), role change, deactivate/reactivate, and the audit log
 * (`team.auditLog`). Owner/admin only on the backend — non-admins see
 * the honest "admin only" state.
 *
 * The server guards the last owner: demoting or deactivating the last
 * owner fails with a clear error, shown here instead of a crash.
 */
import { ScrollView, Text, View, Pressable, TextInput, ActivityIndicator } from "react-native";
import { useRouter } from "expo-router";
import { useState } from "react";

import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useColors } from "@/hooks/use-colors";
import {
  TEAM_ROLES,
  formatAuditDetails,
  roleLabel,
  useMe,
  useTeam,
  useTeamAuditLog,
  useTeamDeactivate,
  useTeamInvite,
  useTeamReactivate,
  useTeamUpdateRole,
  type StaffRole,
  type TeamMember,
} from "@/lib/phase8";

function MemberRow({
  member,
  isSelf,
  onRoleChange,
  onToggleActive,
  busy,
}: {
  member: TeamMember;
  isSelf: boolean;
  onRoleChange: (role: StaffRole) => void;
  onToggleActive: () => void;
  busy: boolean;
}) {
  const colors = useColors();
  return (
    <View className="bg-surface rounded-xl p-4 border border-border mb-3">
      <View className="flex-row items-center justify-between">
        <View className="flex-1">
          <Text className="text-base font-semibold text-foreground">
            {member.name ?? member.email ?? `User #${member.id}`}
            {isSelf ? " (you)" : ""}
          </Text>
          <Text className="text-sm text-muted">{member.email}</Text>
          <Text className="text-sm text-muted mt-1">
            {roleLabel(member.role)}
            {member.isActive === false ? " · Deactivated" : ""}
          </Text>
        </View>
        <Pressable
          onPress={onToggleActive}
          disabled={busy}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className={`px-3 py-2 rounded-full border ${
            member.isActive === false ? "bg-primary border-primary" : "border-border"
          }`}
        >
          <Text
            className={`text-sm font-medium ${
              member.isActive === false ? "text-white" : "text-foreground"
            }`}
          >
            {member.isActive === false ? "Reactivate" : "Deactivate"}
          </Text>
        </Pressable>
      </View>

      <View className="flex-row flex-wrap mt-3">
        {TEAM_ROLES.map((role) => {
          const selected = member.role === role;
          return (
            <Pressable
              key={role}
              onPress={() => {
                if (!selected) onRoleChange(role);
              }}
              disabled={busy}
              style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
              className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${
                selected ? "bg-primary border-primary" : "bg-surface border-border"
              }`}
            >
              <Text className={`text-sm ${selected ? "text-white font-medium" : "text-foreground"}`}>
                {roleLabel(role)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function TeamScreen() {
  const router = useRouter();
  const colors = useColors();
  const { user: me } = useMe();
  const { members, invitations, isLoading, forbidden, error, refetch } = useTeam();
  const { entries: auditEntries, isLoading: auditLoading } = useTeamAuditLog(50);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<StaffRole>("technician");
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<number | null>(null);

  const inviteMutation = useTeamInvite();
  const updateRoleMutation = useTeamUpdateRole();
  const deactivateMutation = useTeamDeactivate();
  const reactivateMutation = useTeamReactivate();

  const handleInvite = () => {
    if (!inviteEmail.trim().includes("@")) {
      setActionError("Please enter a valid email address.");
      return;
    }
    setActionError(null);
    setInviteLink(null);
    inviteMutation.mutate(
      { email: inviteEmail.trim(), role: inviteRole },
      {
        onSuccess: (result) => {
          setInviteLink(result.inviteLink);
          setInviteEmail("");
          void refetch();
        },
        onError: (err) => setActionError(err.message || "Could not send the invitation."),
      },
    );
  };

  const handleRoleChange = (member: TeamMember, role: StaffRole) => {
    setActionError(null);
    setBusyUserId(member.id);
    updateRoleMutation.mutate(
      { userId: member.id, role },
      {
        onSuccess: () => void refetch(),
        onError: (err) => setActionError(err.message || "Could not change the role."),
        onSettled: () => setBusyUserId(null),
      },
    );
  };

  const handleToggleActive = (member: TeamMember) => {
    setActionError(null);
    setBusyUserId(member.id);
    const mutation = member.isActive === false ? reactivateMutation : deactivateMutation;
    mutation.mutate(
      { userId: member.id },
      {
        onSuccess: () => void refetch(),
        onError: (err) => setActionError(err.message || "Could not update the member."),
        onSettled: () => setBusyUserId(null),
      },
    );
  };

  if (isLoading) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]} className="items-center justify-center">
        <ActivityIndicator size="large" color={colors.primary} />
      </ScreenContainer>
    );
  }

  if (forbidden) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-xl font-bold text-foreground text-center">Admin only</Text>
          <Text className="text-base text-muted mt-2 text-center">
            Only the business owner or an admin can manage the team.
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  if (error) {
    return (
      <ScreenContainer edges={["top", "left", "right", "bottom"]}>
        <View className="flex-1 items-center justify-center px-6">
          <Text className="text-base text-error text-center">
            {error instanceof Error ? error.message : "Could not load the team."}
          </Text>
        </View>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer edges={["top", "left", "right", "bottom"]}>
      <View className="flex-row items-center px-4 py-4 border-b border-border">
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="w-10 h-10 items-center justify-center"
        >
          <IconSymbol name="arrow.left" size={24} color={colors.foreground} />
        </Pressable>
        <Text className="text-lg font-semibold text-foreground flex-1 text-center pr-10">Team</Text>
      </View>

      <ScrollView className="flex-1 px-4 pt-4" showsVerticalScrollIndicator={false}>
        {/* Invite */}
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
          Invite a team member
        </Text>
        <View className="mb-2">
          <TextInput
            className="bg-surface border border-border rounded-xl px-4 py-3 text-base text-foreground"
            value={inviteEmail}
            onChangeText={setInviteEmail}
            placeholder="teammate@company.com"
            placeholderTextColor={colors.muted}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>
        <View className="flex-row flex-wrap mb-3">
          {TEAM_ROLES.map((role) => {
            const selected = inviteRole === role;
            return (
              <Pressable
                key={role}
                onPress={() => setInviteRole(role)}
                style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
                className={`px-3 py-1.5 rounded-full border mr-2 mb-2 ${
                  selected ? "bg-primary border-primary" : "bg-surface border-border"
                }`}
              >
                <Text className={`text-sm ${selected ? "text-white font-medium" : "text-foreground"}`}>
                  {roleLabel(role)}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Pressable
          onPress={handleInvite}
          disabled={inviteMutation.isPending}
          style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }]}
          className="bg-primary py-3 rounded-xl items-center mb-3"
        >
          {inviteMutation.isPending ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text className="text-white font-semibold">Send invitation</Text>
          )}
        </Pressable>

        {inviteLink ? (
          <View className="bg-success/10 border border-success/30 rounded-xl p-4 mb-4">
            <Text className="text-base font-semibold text-foreground">Invitation created</Text>
            <Text className="text-sm text-muted mt-1">
              No email provider is connected yet, so share this link with your team member
              yourself. It is shown once — it will not appear again.
            </Text>
            <Text className="text-base text-foreground mt-2" selectable>
              {inviteLink}
            </Text>
          </View>
        ) : null}

        {invitations.length > 0 ? (
          <View className="bg-surface rounded-xl p-4 border border-border mb-4">
            <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-2">
              Pending invitations
            </Text>
            {invitations.map((inv) => (
              <Text key={inv.id} className="text-sm text-foreground mt-1">
                {inv.email} · {roleLabel(inv.role)} · expires{" "}
                {new Date(inv.expiresAt).toLocaleDateString()}
              </Text>
            ))}
          </View>
        ) : null}

        {actionError ? (
          <Text className="mb-4 text-base text-error">{actionError}</Text>
        ) : null}

        {/* Members */}
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3">
          Members ({members.length})
        </Text>
        {members.map((member) => (
          <MemberRow
            key={member.id}
            member={member}
            isSelf={me?.id === member.id}
            onRoleChange={(role) => handleRoleChange(member, role)}
            onToggleActive={() => handleToggleActive(member)}
            busy={busyUserId === member.id}
          />
        ))}

        {/* Audit log */}
        <Text className="text-sm font-semibold text-muted uppercase tracking-wide mb-3 mt-4">
          Audit log
        </Text>
        {auditLoading ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : auditEntries.length === 0 ? (
          <Text className="text-sm text-muted mb-4">No team or billing events yet.</Text>
        ) : (
          auditEntries.map((entry) => (
            <View key={entry.id} className="bg-surface rounded-xl p-3 border border-border mb-2">
              <Text className="text-sm font-medium text-foreground">{entry.action}</Text>
              {formatAuditDetails(entry.details) ? (
                <Text className="text-sm text-muted mt-1">{formatAuditDetails(entry.details)}</Text>
              ) : null}
              <Text className="text-xs text-muted mt-1">
                {new Date(entry.createdAt).toLocaleString()}
              </Text>
            </View>
          ))
        )}

        <View className="h-24" />
      </ScrollView>
    </ScreenContainer>
  );
}
