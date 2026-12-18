'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  ChevronRight,
  Ellipsis,
  Library,
  Sparkles,
  Table2,
  Workflow,
  MessageCircle,
  Shield,
  X,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { useWorkspace } from './workspace-provider';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuAction,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from '../ui/sidebar';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '../ui/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { OrganizationMenu } from './organization-menu';
import { UserMenu } from './user-menu';
import { Button } from '../ui/button';
import { RecentChats } from '../chat/chat-history';
import { createChatClient } from '../../lib/chat-client';
import { createMattersClient, type MattersApi } from '../../lib/matters-api';
import { requestRouteHeadingFocus } from './navigation-focus';
import { shouldOpenNewChatShortcut } from '../../lib/chat-navigation';

type Destination = { title: string; href: string; shortcutHint?: boolean };

/**
 * The visible hint for the New chat shortcut (Ctrl/Cmd + Alt + N). It is
 * decoration: the link's accessible name stays "New chat". The Apple form is
 * chosen after mount, so server and client markup agree.
 */
function NewChatShortcutHint() {
  const [apple, setApple] = useState(false);
  useEffect(() => {
    setApple(/^(Mac|iPhone|iPad|iPod)/.test(window.navigator.platform));
  }, []);
  return (
    <span
      data-slot="shortcut-hint"
      aria-hidden="true"
      className="ml-auto text-xs tracking-[0.04em] text-muted-foreground"
    >
      {apple ? '⌘ ⌥ N' : 'Ctrl Alt N'}
    </span>
  );
}

function NavigationGroup({
  title,
  icon: Icon,
  active,
  defaultOpen = active,
  collapsedMenu = false,
  activeHref,
  destinations,
  onNavigate,
}: {
  title: string;
  icon: typeof Shield;
  active: boolean;
  /** Open on first render. Defaults to open only while a destination is active. */
  defaultOpen?: boolean;
  /**
   * A destination that counts as current even though the pathname does not
   * match it — e.g. the matter that owns the open chat (r18 highlights both).
   */
  activeHref?: string;
  /**
   * In the collapsed (icon) sidebar the sub-items are hidden. With this set,
   * the icon opens a menu with the same destinations, so they stay reachable
   * by keyboard without expanding the sidebar.
   */
  collapsedMenu?: boolean;
  destinations: Destination[];
  onNavigate: () => void;
}) {
  const pathname = usePathname() ?? '';
  const { isMobile, setOpenMobile, state } = useSidebar();
  if (collapsedMenu && !isMobile && state === 'collapsed')
    return (
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                tooltip={title}
                isActive={active}
                aria-label={`${title} navigation`}
              />
            }
          >
            <Icon aria-hidden="true" />
            <span>{title}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" className="min-w-40">
            {destinations.map(({ title: label, href }) => (
              <DropdownMenuItem
                key={href}
                aria-current={
                  pathname === href || href === activeHref ? 'page' : undefined
                }
                render={
                  <Link
                    href={href}
                    onNavigate={() => {
                      if (pathname !== href) onNavigate();
                    }}
                  />
                }
              >
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    );
  return (
    <Collapsible
      defaultOpen={defaultOpen}
      className="group/collapsible"
      render={<SidebarMenuItem />}
    >
      <SidebarMenuButton
        tooltip={title}
        isActive={false}
        onClick={() => {
          if (isMobile) setOpenMobile(false);
        }}
        render={
          <Link
            href={destinations[0]?.href ?? '/workspace'}
            onNavigate={() => {
              const href = destinations[0]?.href;
              if (href && pathname !== href) onNavigate();
            }}
          />
        }
      >
        <Icon aria-hidden="true" />
        <span>{title}</span>
      </SidebarMenuButton>
      <CollapsibleTrigger
        render={
          <SidebarMenuAction
            aria-label={`Toggle ${title} navigation`}
            className="top-1 right-0 size-6 p-0 peer-data-[size=default]/menu-button:top-1"
          />
        }
      >
        <ChevronRight
          aria-hidden="true"
          className="text-muted-foreground transition-transform duration-200 group-data-open/collapsible:rotate-90"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <SidebarMenuSub>
          {destinations.map(({ title: label, href, shortcutHint }) => {
            const current = pathname === href || href === activeHref;
            return (
              <SidebarMenuSubItem key={href}>
                <SidebarMenuSubButton
                  isActive={current}
                  className="in-data-[workspace-error]:data-active:bg-transparent in-data-[workspace-error]:data-active:font-normal"
                  aria-current={current ? 'page' : undefined}
                  onClick={() => {
                    if (isMobile) setOpenMobile(false);
                  }}
                  render={
                    <Link
                      href={href}
                      onNavigate={() => {
                        if (pathname !== href) onNavigate();
                      }}
                    />
                  }
                >
                  <span>{label}</span>
                  {shortcutHint ? <NewChatShortcutHint /> : null}
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            );
          })}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Matters navigation group: five most recently active matters + All matters. */
function MattersNav({
  client,
  orgId,
  openChatProjectId,
  onNavigate,
}: {
  client: MattersApi;
  orgId: string;
  /** The project that owns the open chat — its row highlights as current. */
  openChatProjectId?: string;
  onNavigate: () => void;
}) {
  const pathname = usePathname() ?? '';
  const matters = useQuery({
    queryKey: ['matters', orgId, 'nav'],
    queryFn: ({ signal }) =>
      client.list({ sort: 'activity', limit: 5 }, signal),
    retry: false,
  });
  const destinations: Destination[] = [
    ...(matters.data?.items ?? []).map((m) => ({
      title: m.name,
      href: `/matters/${m.id}`,
    })),
    { title: 'All matters', href: '/matters' },
  ];
  return (
    <NavigationGroup
      title="Matters"
      icon={Briefcase}
      active={pathname.startsWith('/matters')}
      defaultOpen
      collapsedMenu
      {...(openChatProjectId
        ? { activeHref: `/matters/${openChatProjectId}` }
        : {})}
      onNavigate={onNavigate}
      destinations={destinations}
    />
  );
}

export function AppSidebar() {
  const { identity, chatTitle } = useWorkspace();
  const router = useRouter();
  const { isMobile, setOpenMobile, state } = useSidebar();
  const mobileNavigation = useRef<{
    from: string;
    pathnameChanged: boolean;
    sheetClosed: boolean;
    headingFocused: boolean;
  } | null>(null);
  const pathname = usePathname() ?? '';
  const chatClient = useMemo(() => createChatClient({ baseUrl: '/api' }), []);
  const mattersClient = useMemo(
    () => createMattersClient({ baseUrl: '/api' }),
    [],
  );
  const chatScope = identity
    ? { orgId: identity.organization.id, userId: identity.user.id }
    : null;
  const currentChatId = /^\/chats\/([0-9a-f-]{36})$/i.exec(pathname)?.[1];
  // r18: while a project chat is open the sidebar highlights both the chat in
  // Recent and the matter it belongs to in the Matters group.
  const openChatProjectId =
    currentChatId && chatTitle?.chatId === currentChatId
      ? chatTitle.projectId
      : undefined;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!shouldOpenNewChatShortcut(event)) return;
      event.preventDefault();
      router.push('/workspace');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [router]);
  const finishMobileNavigation = useCallback(() => {
    const pending = mobileNavigation.current;
    if (!pending?.pathnameChanged || !pending.sheetClosed) return;
    if (pending.headingFocused) return;
    const heading = document.querySelector<HTMLElement>(
      '#main h1[tabindex="-1"]',
    );
    if (!heading) return;
    heading.focus();
    pending.headingFocused = true;
  }, []);
  useEffect(() => {
    const pending = mobileNavigation.current;
    if (pending && pathname !== pending.from) {
      pending.pathnameChanged = true;
      finishMobileNavigation();
    }
  }, [finishMobileNavigation, pathname]);
  const requestNavigationFocus = () => {
    requestRouteHeadingFocus();
    if (isMobile && !mobileNavigation.current) {
      mobileNavigation.current = {
        from: pathname,
        pathnameChanged: false,
        sheetClosed: false,
        headingFocused: false,
      };
    }
  };
  if (!identity) return null;

  const viewAllChats = (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          className="text-muted-foreground"
          onClick={() => {
            if (isMobile) setOpenMobile(false);
          }}
          render={
            <Link
              href="/chats"
              onNavigate={() => {
                if (pathname !== '/chats') requestNavigationFocus();
              }}
            />
          }
        >
          <Ellipsis aria-hidden="true" className="-ml-0.5" />
          <span>View all chats</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
  return (
    <Sidebar
      variant="inset"
      collapsible="icon"
      role={isMobile ? undefined : 'complementary'}
      aria-label={isMobile ? undefined : 'Workspace navigation'}
      mobileFinalFocus={() => (mobileNavigation.current ? false : true)}
      onMobileOpenChangeComplete={(open) => {
        if (open) {
          // Keep suppressing opener restoration until the next sheet lifecycle starts.
          mobileNavigation.current = null;
          return;
        }
        const pending = mobileNavigation.current;
        if (!pending) return;
        pending.sheetClosed = true;
        finishMobileNavigation();
      }}
    >
      <SidebarHeader>
        <OrganizationMenu identity={identity} />
        {isMobile ? (
          <div className="sr-only focus-within:not-sr-only focus-within:absolute focus-within:top-2 focus-within:right-2 focus-within:z-10">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Close navigation"
              onClick={() => setOpenMobile(false)}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        ) : null}
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Primary navigation" className="flex flex-col">
          <SidebarGroup>
            <div
              aria-hidden="true"
              data-slot="sidebar-group-spacer"
              className="h-2"
            />
            <SidebarMenu>
              <NavigationGroup
                title="Assistant"
                icon={MessageCircle}
                active={
                  pathname === '/workspace' || pathname.startsWith('/chats')
                }
                defaultOpen
                collapsedMenu
                onNavigate={requestNavigationFocus}
                destinations={[
                  { title: 'New chat', href: '/workspace', shortcutHint: true },
                  { title: 'Chats', href: '/chats' },
                ]}
              />
              <NavigationGroup
                title="Library"
                icon={Library}
                active={pathname.startsWith('/library')}
                defaultOpen
                collapsedMenu
                onNavigate={requestNavigationFocus}
                destinations={[
                  { title: 'Files', href: '/library/personal/files' },
                  { title: 'Templates', href: '/library/personal/templates' },
                ]}
              />
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip="Workflows"
                  isActive={pathname.startsWith('/workflows')}
                  onClick={() => {
                    if (isMobile) setOpenMobile(false);
                  }}
                  render={
                    <Link
                      href="/workflows"
                      onNavigate={() => {
                        if (pathname !== '/workflows') requestNavigationFocus();
                      }}
                    />
                  }
                >
                  <Workflow aria-hidden="true" />
                  <span>Workflows</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip="Skills"
                  isActive={pathname.startsWith('/skills')}
                  onClick={() => {
                    if (isMobile) setOpenMobile(false);
                  }}
                  render={
                    <Link
                      href="/skills"
                      onNavigate={() => {
                        if (pathname !== '/skills') requestNavigationFocus();
                      }}
                    />
                  }
                >
                  <Sparkles aria-hidden="true" />
                  <span>Skills</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip="Tabular reviews"
                  isActive={pathname.startsWith('/reviews')}
                  onClick={() => {
                    if (isMobile) setOpenMobile(false);
                  }}
                  render={
                    <Link
                      href="/reviews"
                      onNavigate={() => {
                        if (pathname !== '/reviews') requestNavigationFocus();
                      }}
                    />
                  }
                >
                  <Table2 aria-hidden="true" />
                  <span>Tabular reviews</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
              {chatScope ? (
                <MattersNav
                  client={mattersClient}
                  orgId={chatScope.orgId}
                  {...(openChatProjectId ? { openChatProjectId } : {})}
                  onNavigate={requestNavigationFocus}
                />
              ) : null}
              {identity.platformAdmin ? (
                <NavigationGroup
                  title="Platform"
                  icon={Shield}
                  active={pathname.startsWith('/platform/')}
                  onNavigate={requestNavigationFocus}
                  destinations={[
                    { title: 'Accounts', href: '/platform/accounts' },
                    {
                      title: 'Organizations',
                      href: '/platform/organizations',
                    },
                  ]}
                />
              ) : null}
            </SidebarMenu>
          </SidebarGroup>
        </nav>
        {state === 'expanded' || isMobile ? (
          <SidebarGroup role="group" aria-label="Recent chats">
            <SidebarGroupLabel>Recent</SidebarGroupLabel>
            {chatScope ? (
              <RecentChats
                client={chatClient}
                scope={chatScope}
                onNavigate={requestNavigationFocus}
                onCloseMobile={() => {
                  if (isMobile) setOpenMobile(false);
                }}
                {...(currentChatId ? { currentChatId } : {})}
                viewAll={viewAllChats}
              />
            ) : null}
            {chatScope ? null : viewAllChats}
          </SidebarGroup>
        ) : null}
      </SidebarContent>
      <SidebarFooter>
        <UserMenu onMobileNavigate={requestNavigationFocus} />
      </SidebarFooter>
    </Sidebar>
  );
}
