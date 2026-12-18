from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('trafego', '0001_initial')]

    operations = [
        migrations.AddField(model_name='camera', name='ultima_a', field=models.IntegerField(null=True)),
        migrations.AddField(model_name='camera', name='ultima_b', field=models.IntegerField(null=True)),
    ]
