import { type Component, For, Match, Show, Switch } from 'solid-js'
import { useMutation, useQuery, useQueryClient } from '@tanstack/solid-query'
import { ORPCError } from '@orpc/client'
import { FaSolidUserMinus, FaSolidUserPlus } from 'solid-icons/fa'
import { orpcPrivate } from '../../../lib/orpc/client'
import { Avatar } from '../../ui/Avatar'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/Dialog'
import { SearchField } from '../../ui/Form'
import { ListRow } from '../../ui/ListRow'
import { Alert, EmptyState, Spinner } from '../../ui/Status'
import { useUserSearch } from '../../../lib/useUserSearch'
import {
  createConfirm,
  searchName,
  UserSearchResults,
} from '../users/user-dashboard/common/UserList.tsx'
import { DonationReader } from '../donationReader/DonationReader'

/** One allow-listed tester; name and slug are null when the user (or its Tiltify account) is gone. */
type Tester = {
  userId: number
  tiltifyName: string | null
  tiltifySlug: string | null
}

const testerName = (tester: Tester) => tester.tiltifyName || 'Unknown user'

const errorMessage = (error: unknown, notFound: string, fallback: string) => {
  if (error instanceof ORPCError && error.code === 'NOT_FOUND') return notFound
  return error instanceof Error && error.message ? error.message : fallback
}

const BetaTesters: Component = () => {
  const admin = orpcPrivate.donationReader.admin
  const qc = useQueryClient()
  const userSearch = useUserSearch()
  const confirm = createConfirm<Tester>()

  const testersQuery = useQuery(() => admin.testers.queryOptions())

  // Both mutations return the updated list
  const setList = (list: Tester[]) =>
    qc.setQueryData(admin.testers.queryKey(), list)

  const add = useMutation(() =>
    admin.addTester.mutationOptions({ onSuccess: setList }),
  )
  const remove = useMutation(() =>
    admin.removeTester.mutationOptions({ onSuccess: setList }),
  )

  const isTester = (userId: number) =>
    (testersQuery.data ?? []).some((t) => t.userId === userId)

  const targetName = () => {
    const target = confirm.target()
    return target ? testerName(target) : 'this user'
  }

  const handleAdd = async (userId: number) => {
    remove.reset()
    try {
      await add.mutateAsync({ userId })
      userSearch.clear()
    } catch {
      // Shown by the mutation state
    }
  }

  return (
    <section class="flex flex-col gap-3">
      <div class="flex flex-col gap-1">
        <h3 class="font-semibold">Beta testers</h3>
        <p class="text-fg-muted text-sm">
          Testers can open the reader for their own campaigns. Admins always
          have access.
        </p>
      </div>

      <Show when={remove.error}>
        {(error) => (
          <Alert tone="danger">
            {errorMessage(
              error(),
              'That user no longer exists.',
              'Failed to remove the tester.',
            )}
          </Alert>
        )}
      </Show>

      <Switch>
        <Match when={testersQuery.isLoading}>
          <Spinner label="Loading…" />
        </Match>
        <Match when={testersQuery.error}>
          {(error) => (
            <Alert tone="danger">
              Failed to load testers: {error().message}
            </Alert>
          )}
        </Match>
        <Match when={(testersQuery.data ?? []).length === 0}>
          <EmptyState title="No testers yet" class="py-4">
            Add a user below to give them access to the reader.
          </EmptyState>
        </Match>
        <Match when={testersQuery.data}>
          {(testers) => (
            <div class="grid gap-2">
              <For each={testers()}>
                {(tester) => (
                  <ListRow
                    surface="group"
                    trailingAlign="center"
                    media={
                      <Avatar
                        alt=""
                        size="md"
                        shape="circle"
                        fallback={testerName(tester)[0].toUpperCase()}
                      />
                    }
                    title={
                      <Show when={tester.tiltifySlug} fallback={testerName(tester)}>
                        {(slug) => (
                          <a
                            href={`/${slug()}`}
                            target="_blank"
                            class="hover:underline"
                          >
                            {testerName(tester)}
                          </a>
                        )}
                      </Show>
                    }
                    subline={
                      <>
                        <Show when={tester.tiltifySlug}>
                          {(slug) => <>{slug()} · </>}
                        </Show>
                        ID {tester.userId}
                      </>
                    }
                    trailing={
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={remove.isPending}
                        aria-label={`Remove ${testerName(tester)} from the testers`}
                        onClick={() => {
                          remove.reset()
                          confirm.ask(tester)
                        }}
                      >
                        <FaSolidUserMinus class="size-3" aria-hidden="true" />
                        Remove
                      </Button>
                    }
                  />
                )}
              </For>
            </div>
          )}
        </Match>
      </Switch>

      <div class="flex flex-col gap-3">
        <SearchField
          label="Search for a user to add as a tester"
          placeholder="Add tester: search by username"
          value={userSearch.searchInput()}
          onInput={(value) => {
            add.reset()
            userSearch.handleSearchInput(value)
          }}
          loading={
            userSearch.isLoading() && userSearch.searchInput().length > 0
          }
        />
        <Show when={userSearch.searchInput().length > 0}>
          <UserSearchResults
            results={userSearch.results()}
            query={userSearch.debouncedInput()}
            loading={userSearch.isLoading()}
            searchError={userSearch.hasError() && userSearch.errorMessage()}
            actionError={
              add.isError &&
              errorMessage(
                add.error,
                'That user no longer exists.',
                'Failed to add the tester.',
              )
            }
            purpose={<>to add as a tester</>}
            action={(user) => (
              <Show
                when={!isTester(user.userId)}
                fallback={
                  <Button size="sm" disabled>
                    Added
                  </Button>
                }
              >
                <Button
                  size="sm"
                  variant="accent"
                  disabled={add.isPending}
                  aria-label={`Add ${searchName(user)} as a tester`}
                  onClick={() => handleAdd(user.userId)}
                >
                  <FaSolidUserPlus class="size-3" aria-hidden="true" />
                  {add.isPending ? 'Adding…' : 'Add'}
                </Button>
              </Show>
            )}
          />
        </Show>
      </div>

      <ConfirmDialog
        open={confirm.isOpen()}
        onOpenChange={confirm.onOpenChange}
        title="Remove tester"
        text={
          <>
            Remove {targetName()} from the testers? They lose access to the
            donation reader.
          </>
        }
        confirmLabel="Remove"
        tone="danger"
        pending={remove.isPending}
        onConfirm={() =>
          confirm.run((row) => remove.mutateAsync({ userId: row.userId }))
        }
      />
    </section>
  )
}

/**
 * Tester allow-list + the reader with the admin campaign picker. The section is not force-mounted,
 * so the reader (and its socket) only exists while the section is open.
 */
export const AdminDonationReaderSection: Component = () => (
  <>
    <BetaTesters />
    <section class="flex flex-col gap-3">
      <h3 class="font-semibold">Reader</h3>
      <DonationReader mode="admin" />
    </section>
  </>
)
