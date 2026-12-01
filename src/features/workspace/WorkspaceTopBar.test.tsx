import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { WorkspaceTopBar } from './WorkspaceTopBar';

describe('WorkspaceTopBar', () => {
  it('renders title, subtitle, search placeholder, and preview badge', () => {
    const handleFocus = vi.fn();
    render(
      <MemoryRouter>
        <WorkspaceTopBar
          title="Home Overview"
          subtitle="Daily task summary"
          onSearchFocus={handleFocus}
        />
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { name: /home overview/i })).toBeInTheDocument();
    expect(screen.getByText('Daily task summary')).toBeInTheDocument();
    expect(screen.getByText('Interactive Preview')).toBeInTheDocument();
    expect(screen.getByText('Demo User')).toBeInTheDocument();
    expect(screen.getByText('Personal Workspace')).toBeInTheDocument();

    const searchInput = screen.getByLabelText(/search tasks/i);
    fireEvent.focus(searchInput);
    expect(handleFocus).toHaveBeenCalledTimes(1);
  });

  it('renders the profile menu with theme, settings, and sign-out actions', () => {
    const handleSignOut = vi.fn();
    const handleOpenSettings = vi.fn();
    render(
      <MemoryRouter>
        <WorkspaceTopBar onSignOut={handleSignOut} onOpenSettings={handleOpenSettings} />
      </MemoryRouter>
    );

    const avatar = screen.getByRole('button', { name: /user profile menu/i });
    fireEvent.click(avatar);
    expect(screen.getByRole('menu', { name: /user profile options/i })).toBeInTheDocument();
    expect(screen.getByText('Atmosphere & Theme')).toBeInTheDocument();
    expect(screen.getByText('Demo User')).toBeInTheDocument();
    expect(screen.getByText('Personal Workspace')).toBeInTheDocument();
    expect(screen.getByTitle('Switch theme to Auto')).toBeInTheDocument();
    expect(screen.getByTitle('Switch theme to Day')).toBeInTheDocument();
    expect(screen.getByTitle('Switch theme to Dusk')).toBeInTheDocument();
    expect(screen.getByTitle('Switch theme to Night')).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Switch theme to Day'));
    expect(localStorage.getItem('vido_theme_mode')).toBe('light');
    fireEvent.click(screen.getByRole('menuitem', { name: /workspace settings/i }));
    expect(handleOpenSettings).toHaveBeenCalledTimes(1);

    fireEvent.click(avatar);
    fireEvent.click(screen.getByRole('menuitem', { name: /sign out/i }));
    expect(handleSignOut).toHaveBeenCalledTimes(1);
  });

  it('closes the profile menu on Escape and outside click', () => {
    render(
      <MemoryRouter>
        <WorkspaceTopBar />
      </MemoryRouter>
    );
    const avatar = screen.getByRole('button', { name: /user profile menu/i });

    fireEvent.click(avatar);
    expect(screen.getByRole('menu', { name: /user profile options/i })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: /user profile options/i })).not.toBeInTheDocument();

    fireEvent.click(avatar);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu', { name: /user profile options/i })).not.toBeInTheDocument();
  });

  it('toggles the sidebar from the top bar', () => {
    const handleToggle = vi.fn();
    const { rerender } = render(
      <MemoryRouter>
        <WorkspaceTopBar isSidebarCollapsed={false} onToggleSidebar={handleToggle} />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole('button', { name: /collapse sidebar/i }));
    expect(handleToggle).toHaveBeenCalledTimes(1);

    rerender(
      <MemoryRouter>
        <WorkspaceTopBar isSidebarCollapsed onToggleSidebar={handleToggle} />
      </MemoryRouter>
    );
    expect(screen.getByRole('button', { name: /expand sidebar/i })).toBeInTheDocument();
  });

  it('shows the settings page controls when the settings route is active', () => {
    render(
      <MemoryRouter initialEntries={['/workspace/settings']}>
        <WorkspaceTopBar basePath="/workspace" isSettings />
      </MemoryRouter>
    );
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to dashboard/i })).toBeInTheDocument();
    expect(screen.getByText('Preferences & Customization')).toBeInTheDocument();
    expect(screen.queryByLabelText(/search tasks/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/filter tasks/i)).not.toBeInTheDocument();
  });

  it('renders notification bell with pending team invitations and allows responding', () => {
    const handleRespond = vi.fn().mockResolvedValue(undefined);
    const mockInvites = [
      {
        id: 'invite-topbar-1',
        teamId: 'team-topbar',
        teamName: 'Beta Launch',
        inviterId: 'lead-1',
        inviterName: 'Sarah Chen',
        inviterEmail: 'sarah@vido.app',
        inviteeEmail: 'alex@vido.app',
        status: 'pending' as const,
        createdAt: '2026-11-18T10:00:00Z',
      },
    ];

    render(
      <MemoryRouter>
        <WorkspaceTopBar
          title="Team View"
          invitations={mockInvites}
          onRespondInvitation={handleRespond}
        />
      </MemoryRouter>
    );

    expect(screen.getByRole('button', { name: /notifications: 1 pending/i })).toBeInTheDocument();
    expect(screen.getByTestId('notification-badge')).toHaveTextContent('1');

    fireEvent.click(screen.getByRole('button', { name: /notifications: 1 pending/i }));
    expect(screen.getByText('Beta Launch')).toBeInTheDocument();
  });

  it('renders current date dynamically in top bar badge', () => {
    render(
      <MemoryRouter>
        <WorkspaceTopBar title="Date Test" />
      </MemoryRouter>
    );

    const dateBadge = screen.getByTestId('topbar-date');
    expect(dateBadge).toBeInTheDocument();
    expect(dateBadge.textContent).not.toBe('');
  });

  it('renders custom currentDate prop when provided', () => {
    render(
      <MemoryRouter>
        <WorkspaceTopBar title="Date Test" currentDate="Friday, 25 Dec 2026" />
      </MemoryRouter>
    );

    expect(screen.getByText('Friday, 25 Dec 2026')).toBeInTheDocument();
  });
});
