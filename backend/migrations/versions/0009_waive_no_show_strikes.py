from alembic import op
import sqlalchemy as sa

revision = "0009_waive_no_show_strikes"
down_revision = "0008_vehicle_removal"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("reservations", sa.Column("strike_waived_at", sa.DateTime(timezone=True)), schema="parking")


def downgrade():
    op.drop_column("reservations", "strike_waived_at", schema="parking")
