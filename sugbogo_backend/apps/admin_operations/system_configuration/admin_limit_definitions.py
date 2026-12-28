"""Define the team's policy for how many Admin accounts may hold access at once."""

# The limit a new installation starts with. A Super Admin can change it later.
STARTING_ADMIN_LIMIT = 3

# The highest limit the system accepts. Raising it requires a code change and migration.
MAXIMUM_ADMIN_LIMIT = 5
