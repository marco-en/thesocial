// The running app: shared state providers, then hash routes inside the shell.
//
// To add a section, add it to NAV_ITEMS (navigation.jsx) and give it a route here.

import { HashRouter, Navigate, Route, Routes, useParams } from 'react-router';
import { isAuthorId, isMessageId } from '../core/feed.js';
import { ServicesProvider, useServices } from './state/services.jsx';
import { ViewsProvider, useViews } from './state/views.jsx';
import { ChatsProvider, useConversation } from './state/chats.jsx';
import { RefsProvider } from './state/refs.jsx';
import { ToastProvider } from './state/toast.jsx';
import { NoticesProvider } from './state/notices.jsx';
import { PushProvider } from './state/push.jsx';
import { AppShell } from './layout/AppShell.jsx';
import { HomePage } from './pages/HomePage.jsx';
import { EveryonePage } from './pages/EveryonePage.jsx';
import { PeoplePage } from './pages/PeoplePage.jsx';
import { MessagesPage } from './pages/MessagesPage.jsx';
import { ConversationPage } from './pages/ConversationPage.jsx';
import { GroupPage } from './pages/GroupPage.jsx';
import { NoticesPage } from './pages/NoticesPage.jsx';
import { NetworkPage } from './pages/network/NetworkPage.jsx';
import { ProfilePage } from './pages/ProfilePage.jsx';
import { PersonPage } from './pages/PersonPage.jsx';
import { ThreadPage } from './pages/ThreadPage.jsx';

export function App({ services }) {
  return (
    <ServicesProvider services={services}>
      <ViewsProvider>
        <ChatsProvider>
          <RefsProvider>
            <ToastProvider>
              {/* After the toast, which a new notice raises, and after the
                  conversations, which decide what counts as someone you
                  follow (docs/NOTIFICATIONS.md §4.5). */}
              <NoticesProvider>
                {/* Inside the conversations, whose partners are half of who
                    gets a wake key, and inside the views, which are the other
                    half (docs/NOTIFICATIONS.md §5.4). */}
                <PushProvider>
                  <HashRouter>
                    <AppRoutes />
                  </HashRouter>
                </PushProvider>
              </NoticesProvider>
            </ToastProvider>
          </RefsProvider>
        </ChatsProvider>
      </ViewsProvider>
    </ServicesProvider>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="home" element={<HomePage />} />
        <Route path="everyone" element={<EveryonePage />} />
        <Route path="people" element={<PeoplePage />} />
        <Route path="messages" element={<MessagesPage />} />
        <Route path="messages/:id" element={<ConversationRoute />} />
        <Route path="notifications" element={<NoticesPage />} />
        <Route path="network" element={<NetworkPage />} />
        <Route path="me" element={<ProfilePage />} />
        <Route path="u/:id" element={<PersonRoute />} />
        <Route path="p/:author/:id" element={<ThreadRoute />} />
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Route>
    </Routes>
  );
}

/** #/u/<id>: someone's page; your own id shows your profile; a device's id, its person's page. */
function PersonRoute() {
  const { id } = useParams();
  const { identity } = useServices();
  const views = useViews();
  if (!isAuthorId(id)) return <Navigate to="/home" replace />;
  if (views.personOf(id) !== id) return <Navigate to={`/u/${views.personOf(id)}`} replace />;
  if (id === identity.id) return <ProfilePage />;
  return <PersonPage key={id} author={id} />;
}

/**
 * #/messages/<id>: a conversation with one person, or a group.
 *
 * A group id has the shape of an author id — it is a SHA-256 too
 * (docs/MESSAGING.md §6.2) — and belongs to no person, so which of the two
 * screens this is cannot be read off the id. The conversation answers it: only
 * a group has a `group`. A device's id still redirects to its person.
 */
function ConversationRoute() {
  const { id } = useParams();
  const views = useViews();
  const conversation = useConversation(id);
  if (!isAuthorId(id)) return <Navigate to="/messages" replace />;
  if (conversation.group) return <GroupPage key={id} id={id} />;
  if (views.personOf(id) !== id) return <Navigate to={`/messages/${views.personOf(id)}`} replace />;
  return <ConversationPage key={id} partner={id} />;
}

/** #/p/<author>/<id>: a post and its thread. The author names the log the post lives in (§4.3). */
function ThreadRoute() {
  const { author, id } = useParams();
  if (!isAuthorId(author) || !isMessageId(id)) return <Navigate to="/home" replace />;
  return <ThreadPage key={id} author={author} id={id} />;
}
