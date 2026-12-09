from alembic import op
import sqlalchemy as sa

revision = "0010_booking_creation_time"
down_revision = "0009_waive_no_show_strikes"
branch_labels = None
depends_on = None


def upgrade():
    # Keep existing timestamps unknown and record the insertion time for new reservations.
    op.add_column("reservations", sa.Column("created_at", sa.DateTime(timezone=True)), schema="parking")
    op.alter_column("reservations", "created_at", server_default=sa.func.clock_timestamp(), schema="parking")


def downgrade():
    op.drop_column("reservations", "created_at", schema="parking")
